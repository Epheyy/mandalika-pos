package read

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Stock health (inventory reports): per outlet variant, the units in transit, the net sales of the
// last 30 outlet days, the selling-days divisor, the last sale and the dead-stock flag. This file is
// the only implementation of those definitions; the per-location endpoint and the cross-outlet
// dead-stock list both call StockHealth.
//
// Days are calendar days in the outlet zone (COALESCE(timezone,'Asia/Jakarta'), the rule of
// business_date_at). The sums are one grouped read per outlet over its window rows (bounded by
// stock_movements_loc_recorded, then re-filtered on occurred_at); the last sale, the last 0-to-positive
// row and the first row of a key are one index probe each by seq on stock_movements_loc_variant, and every
// time test is made on the one row a probe returns (the seq index cannot range on occurred_at).

// HealthQuery selects the outlets and rows of a stock health read.
type HealthQuery struct {
	OutletID string
	// AllOutlets is the explicit "every active outlet". An empty OutletID with AllOutlets false is an
	// error, never "every outlet".
	AllOutlets bool
	DeadDays   int
	Now        time.Time
	DeadOnly   bool
	Search     string
	Offset     int
	Limit      *int // nil = all rows
	// SkipProbes drops the per-key probes (last sale, last 0-to-positive row, first row): LastSoldAt, DaysSinceSale,
	// StockedSince and Dead are then unset. For callers that only need stock, in transit and the 30-day sales (the
	// Stok rendah / Stok berlebih lists, which read every key of the scope).
	SkipProbes bool
	// OverMaxOnly keeps only the keys whose stock row has a Maks below its stock (max_level IS NOT NULL AND stock >
	// max_level) in kv: the Stok berlebih list, whose membership needs nothing else. It narrows the kv rows (so the
	// result), not the sales/refunds scan, which only a search narrows. The values of a kept key are unchanged.
	OverMaxOnly bool
}

// HealthRow is one variant of one outlet. StockedSince and LastCountedAt are filled only for DeadOnly.
// SoldLast30 is 0 on DeadOnly reads (the sales and refunds CTEs are skipped) and must not be displayed.
type HealthRow struct {
	OutletID, OutletName, ProductID, ProductName, VariantSize, Sku string
	Timezone                                                       string // the outlet's zone name
	Barcode                                                        *string
	Stock, InTransit, SoldLast30, SellingDays                      int
	LastSoldAt                                                     *time.Time
	DaysSinceSale                                                  *int
	StockedSince                                                   *time.Time
	Dead                                                           bool
	LastCountedAt                                                  *time.Time
}

// HealthSummary totals the rows a query matched (all pages).
type HealthSummary struct{ Variants, Units, Outlets int }

// inTransitSQL sums the sent quantity of transfers in transit, per destination location and variant.
// %s is the destination condition.
const inTransitSQL = `
SELECT COALESCE(t.dest_outlet_id, t.dest_warehouse_id) AS loc_id, ti.product_id, ti.variant_size, sum(ti.sent_qty)::int AS qty
FROM transfers t JOIN transfer_items ti ON ti.transfer_id = t.id
WHERE t.status = 'in_transit' AND %s
GROUP BY 1, 2, 3`

// InTransit returns the units in transit to one location, keyed by {productId, variantSize}.
func (r *Repo) InTransit(ctx context.Context, locType, locID string) (map[[2]string]int, error) {
	col := "t.dest_outlet_id"
	if locType == "warehouse" {
		col = "t.dest_warehouse_id"
	}
	rows, err := r.Pool.Query(ctx,
		`SELECT product_id::text, variant_size, qty FROM (`+fmt.Sprintf(inTransitSQL, col+" = $1")+`) q`, locID)
	if err != nil {
		return nil, fmt.Errorf("in transit: %w", err)
	}
	defer rows.Close()
	out := map[[2]string]int{}
	for rows.Next() {
		var pid, size string
		var qty int
		if err := rows.Scan(&pid, &size, &qty); err != nil {
			return nil, fmt.Errorf("in transit scan: %w", err)
		}
		out[[2]string{pid, size}] = qty
	}
	return out, rows.Err()
}

// A sale row of the outlet that no void cancelled (R1). Giveaway rows are sale rows too.
const (
	saleRowSQL   = `m.kind = 'sale' AND m.ref_type = 'order' AND NOT EXISTS (SELECT 1 FROM order_voids v WHERE v.order_id = m.ref_id)`
	keyOfRowSQL  = `m.location_type = 'outlet' AND m.location_id = kv.outlet_id AND m.product_id = kv.product_id AND m.variant_size = kv.variant_size`
	notGiveaway  = ` AND m.dedupe_key NOT LIKE 'giveaway:%%'`
	candidateSQL = `kv.stock > 0 AND (ls.occurred_at IS NULL OR ls.occurred_at < ow.wn)`
	// kvOnlySQL limits a sales or refunds row to the keys kv kept when a search narrowed them ($6 is the search text;
	// OverMaxOnly does not narrow the sales/refunds scan, it only narrows kv itself). With no search, the custom plan
	// folds it to true, so the full read is unchanged.
	kvOnlySQL = `($6::text = '' OR EXISTS (SELECT 1 FROM kv WHERE kv.outlet_id = m.location_id
         AND kv.product_id = m.product_id AND kv.variant_size = m.variant_size))`
	kvOnlyRefundSQL = `($6::text = '' OR EXISTS (SELECT 1 FROM kv WHERE kv.outlet_id = sm.location_id
         AND kv.product_id = sm.product_id AND kv.variant_size = sm.variant_size))`
)

const stockHealthSQL = `
WITH o AS (
  SELECT ou.id AS outlet_id, ou.name AS outlet_name, COALESCE(ou.timezone, 'Asia/Jakarta') AS z
  FROM outlets ou
  WHERE CASE WHEN $1::bool THEN ou.is_active ELSE ou.id = $2::uuid END
), ow AS (
  SELECT o.outlet_id, o.outlet_name, o.z, d.today,
         ((d.today - 29)::timestamp AT TIME ZONE o.z) AS w30,
         ((d.today - $4::int + 1)::timestamp AT TIME ZONE o.z) AS wn,
         LEAST(
           (SELECT m.occurred_at FROM stock_movements m WHERE m.location_type = 'outlet' AND m.location_id = o.outlet_id
              AND m.kind = 'sale' AND m.ref_type = 'order' ORDER BY m.seq LIMIT 1),
           (SELECT m.occurred_at FROM stock_movements m WHERE m.location_type = 'outlet' AND m.location_id = o.outlet_id
              AND m.kind = 'opening' AND m.ref_type = 'stock_count' ORDER BY m.seq LIMIT 1)) AS start_at
  FROM o, LATERAL (SELECT ($3::timestamptz AT TIME ZONE o.z)::date AS today) d
), transit AS (` + "%s" + `
), keys AS (
  SELECT ow.outlet_id, v.product_id, v.variant_size, v.stock
  FROM ow JOIN outlet_variant_stock v ON v.outlet_id = ow.outlet_id
  WHERE NOT $10::bool OR v.stock > v.max_level
  UNION ALL
  SELECT it.loc_id, it.product_id, it.variant_size, 0
  FROM transit it
  WHERE NOT $10::bool AND NOT EXISTS (SELECT 1 FROM outlet_variant_stock v
                    WHERE v.outlet_id = it.loc_id AND v.product_id = it.product_id AND v.variant_size = it.variant_size)
), kv AS (
  SELECT k.outlet_id, k.product_id, k.variant_size, k.stock, p.name AS product_name,
         COALESCE(pv.sku, '') AS sku, pv.barcode
  FROM keys k
  JOIN products p ON p.id = k.product_id
  LEFT JOIN product_variants pv ON pv.product_id = k.product_id AND pv.size = k.variant_size
  WHERE $6::text = '' OR p.name ILIKE $6 OR pv.sku ILIKE $6 OR pv.barcode ILIKE $6
), sales AS (
  -- NOT $5 (dead only): only sold30 reads this CTE and refunds (selling_days comes from ow.start_at), and the dead-stock
  -- list and its CSV never show sold30 (the dead flag and the last sale come from the per-key probes). Without the guard the planner
  -- scans the whole ledger twice (load test, 2.6M rows: 7.5 s against 0.3 s).
  SELECT m.location_id AS outlet_id, m.product_id, m.variant_size, sum(-m.qty)::int AS qty
  FROM ow
  JOIN stock_movements m ON m.location_type = 'outlet' AND m.location_id = ow.outlet_id
                        AND m.recorded_at >= ow.w30 - interval '7 days'
  -- The static occurred_at bound is looser than the w30 test (w30 is 29 to 30 days, plus at most an hour of zone
  -- change, before $3) and drops nothing. w30 differs per outlet, so without it the planner cannot range an index on
  -- occurred_at and reads the whole ledger (load test: 2.6M rows read to keep 300k, about 1.9 s against 0.4 s).
  WHERE NOT $5::bool AND m.occurred_at >= $3::timestamptz - interval '31 days' AND m.occurred_at >= ow.w30 AND ` + saleRowSQL + `
    AND ` + kvOnlySQL + `
  GROUP BY 1, 2, 3
), refunds AS (
  -- NOT $5 (dead only): same guard as sales.
  SELECT sm.location_id AS outlet_id, sm.product_id, sm.variant_size, sum(ri.quantity)::int AS qty
  FROM order_refunds r
  JOIN order_refund_items ri ON ri.refund_id = r.id
  JOIN orders ro ON ro.id = r.order_id
  JOIN ow ON ro.outlet_id = ow.outlet_id
  JOIN stock_movements sm ON sm.dedupe_key = 'sale:' || ri.order_item_id::text
                         AND sm.location_type = 'outlet' AND sm.location_id = ow.outlet_id
  -- The only window refunds feed is sold30, from w30 (the start of the outlet day 29 days before today). w30 is 29 to
  -- 30 days before $3, so the 31-day static bound is always looser than the w30 test and drops nothing; it lets the planner pick the few recent
  -- refunds before the ledger lookups. The join through orders.outlet_id reaches only the requested outlets' refunds: a sale row sits at the order's outlet (ledger_hooks.go), the same row sm.location_id named.
  WHERE NOT $5::bool AND r.refunded_at >= $3::timestamptz - interval '31 days' AND r.refunded_at >= ow.w30 AND sm.kind = 'sale'
    AND NOT EXISTS (SELECT 1 FROM order_voids v WHERE v.order_id = r.order_id)
    AND ` + kvOnlyRefundSQL + `
  GROUP BY 1, 2, 3
), h AS (
  SELECT ow.outlet_id, ow.outlet_name, ow.z AS tz, kv.product_id, kv.product_name, kv.variant_size, kv.sku, kv.barcode, kv.stock,
         COALESCE(tr.qty, 0) AS in_transit,
         GREATEST(COALESCE(s.qty, 0) - COALESCE(f.qty, 0), 0) AS sold30,
         LEAST(30, GREATEST(1, ow.today - (ow.start_at AT TIME ZONE ow.z)::date + 1)) AS selling_days,
         lsold.occurred_at AS last_sold_at,
         CASE WHEN lsold.occurred_at IS NOT NULL THEN GREATEST(0, ow.today - (lsold.occurred_at AT TIME ZONE ow.z)::date) END AS days_since_sale,
         COALESCE(lc.occurred_at, fr.occurred_at) AS stocked_since,
         (kv.stock > 0 AND (ls.occurred_at IS NULL OR ls.occurred_at < ow.wn)
            AND fr.occurred_at IS NOT NULL AND fr.occurred_at < ow.wn
            AND (lc.occurred_at IS NULL OR lc.occurred_at < ow.wn)) AS dead
  FROM kv
  JOIN ow ON ow.outlet_id = kv.outlet_id
  LEFT JOIN transit tr ON tr.loc_id = kv.outlet_id AND tr.product_id = kv.product_id AND tr.variant_size = kv.variant_size
  LEFT JOIN sales s ON s.outlet_id = kv.outlet_id AND s.product_id = kv.product_id AND s.variant_size = kv.variant_size
  LEFT JOIN refunds f ON f.outlet_id = kv.outlet_id AND f.product_id = kv.product_id AND f.variant_size = kv.variant_size
  LEFT JOIN LATERAL (SELECT m.occurred_at FROM stock_movements m
                     WHERE NOT $9::bool AND ` + keyOfRowSQL + ` AND ` + saleRowSQL + `
                     ORDER BY m.seq DESC LIMIT 1) ls ON true
  LEFT JOIN LATERAL (SELECT m.occurred_at FROM stock_movements m
                     WHERE NOT $9::bool AND ` + keyOfRowSQL + ` AND ` + saleRowSQL + notGiveaway + `
                     ORDER BY m.seq DESC LIMIT 1) lsold ON true
  LEFT JOIN LATERAL (SELECT m.occurred_at FROM stock_movements m
                     WHERE NOT $9::bool AND ` + candidateSQL + ` AND ` + keyOfRowSQL + ` AND m.qty_before <= 0 AND m.qty_after > 0
                     ORDER BY m.seq DESC LIMIT 1) lc ON true
  LEFT JOIN LATERAL (SELECT m.occurred_at FROM stock_movements m
                     WHERE NOT $9::bool AND ` + candidateSQL + ` AND ` + keyOfRowSQL + `
                     ORDER BY m.seq ASC LIMIT 1) fr ON true
), hf AS (
  SELECT * FROM h WHERE NOT $5::bool OR dead
)
SELECT s.total, s.units, s.outlets,
       page.outlet_id::text, page.outlet_name, page.product_id::text, page.product_name, page.variant_size, page.sku, page.barcode,
       page.stock, page.in_transit, page.sold30, page.selling_days, page.last_sold_at, page.days_since_sale,
       page.stocked_since, page.dead, page.last_counted_at, page.tz
FROM (SELECT count(*)::int AS total, COALESCE(sum(stock), 0)::int AS units, count(DISTINCT outlet_id)::int AS outlets FROM hf) s
LEFT JOIN LATERAL (
  SELECT x.*, lcnt.at AS last_counted_at
  FROM (SELECT * FROM hf ORDER BY %s OFFSET $7 LIMIT $8::int) x
  LEFT JOIN LATERAL (
    SELECT max(c.completed_at) AS at
    FROM stock_count_items i JOIN stock_counts c ON c.id = i.stock_count_id
    WHERE $5::bool AND c.outlet_id = x.outlet_id AND ` + countedPredicate + `
      AND i.product_id = x.product_id AND i.variant_size = x.variant_size) lcnt ON true
) page ON true
ORDER BY %s`

const (
	healthOrderDead    = `(last_sold_at IS NOT NULL), CASE WHEN last_sold_at IS NULL THEN stocked_since END, days_since_sale DESC NULLS LAST, stock DESC, outlet_name, product_name, variant_size, product_id`
	healthOrderDefault = `outlet_name, product_name, variant_size, product_id`
)

// StockHealth is the one implementation of the stock health definitions (spec section 5). It
// returns the rows of the page, the number of matching rows over all pages and their totals.
func (r *Repo) StockHealth(ctx context.Context, q HealthQuery) (rows []HealthRow, total int, sum HealthSummary, err error) {
	return r.stockHealth(ctx, r.Pool, q)
}

// stockHealth is StockHealth on db (the pool, or a transaction shared with other reads).
func (r *Repo) stockHealth(ctx context.Context, db batchSender, q HealthQuery) (rows []HealthRow, total int, sum HealthSummary, err error) {
	var outlet *string
	if !q.AllOutlets {
		if _, perr := uuid.Parse(q.OutletID); perr != nil {
			return nil, 0, sum, errors.New("stock health: an outlet id or an explicit all-outlets read is required")
		}
		outlet = &q.OutletID
	}
	search := ""
	if s := strings.TrimSpace(q.Search); s != "" {
		search = "%" + likeEscape(s) + "%"
	}
	order := healthOrderDefault
	if q.DeadOnly {
		order = healthOrderDead
	}
	sql := fmt.Sprintf(stockHealthSQL, fmt.Sprintf(inTransitSQL, "t.dest_outlet_id IN (SELECT outlet_id FROM o)"), order, order)
	rows = []HealthRow{}
	// jit off and a custom plan for this statement only. pgx caches prepared statements, so after five runs Postgres
	// would reuse a generic plan, which assumes 15 outlets and scans the whole ledger (stock-health of the busiest
	// outlet on the load data: 1.2 s generic against 0.1 s custom; numbers in docs/qa/2026-12-02-inventory-reports-explain.md).
	err = pagedBatchPrelude(ctx, db, searchPreludeSQL, sql,
		[]any{q.AllOutlets, outlet, q.Now, q.DeadDays, q.DeadOnly, search, q.Offset, q.Limit, q.SkipProbes, q.OverMaxOnly}, func(res pgx.Rows) error {
			for res.Next() {
				var (
					outletID, outletName, productID, productName, size, sku, tz *string
					barcode                                                     *string
					stock, inTransit, sold, selling                             *int
					lastSold, stockedSince, lastCounted                         *time.Time
					daysSince                                                   *int
					dead                                                        *bool
				)
				if err := res.Scan(&sum.Variants, &sum.Units, &sum.Outlets,
					&outletID, &outletName, &productID, &productName, &size, &sku, &barcode,
					&stock, &inTransit, &sold, &selling, &lastSold, &daysSince, &stockedSince, &dead, &lastCounted, &tz); err != nil {
					return fmt.Errorf("scan: %w", err)
				}
				if productID == nil { // the summary row of an empty page
					continue
				}
				row := HealthRow{
					OutletID: *outletID, OutletName: *outletName, ProductID: *productID, ProductName: *productName,
					VariantSize: *size, Sku: *sku, Timezone: *tz, Barcode: barcode, Stock: *stock, InTransit: *inTransit,
					SoldLast30: *sold, SellingDays: *selling, LastSoldAt: lastSold, DaysSinceSale: daysSince, Dead: *dead,
				}
				if q.DeadOnly {
					row.StockedSince, row.LastCountedAt = stockedSince, lastCounted
				}
				rows = append(rows, row)
			}
			return res.Err()
		})
	if err != nil {
		return nil, 0, sum, fmt.Errorf("stock health: %w", err)
	}
	return rows, sum.Variants, sum, nil
}
