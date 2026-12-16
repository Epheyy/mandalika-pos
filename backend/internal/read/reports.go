package read

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/oapi-codegen/nullable"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/tenderlines"
)

// ReportSummary aggregates the rows selected by the shared OrderFilter (the same
// filter Repo.Orders uses, so the summary and the list/CSV cover identical rows).
//
// A27: two row sets from one filter. Sale set so = completed+partially_refunded+refunded rows
// bound on the SALE day; refund set rb = one row per order_refunds row bound on the REFUND day
// (r.refund_business_date, or r.refunded_at for the legacy instants). totalSales/byPayment/
// products stay still-sold amounts by sale day; gross = all of the sale set (under a method filter,
// its rows in that method: sb); refunds = all of rb;
// net = gross - refunds. NEVER totalSales - totalRefunds: a refunded sale is already missing from
// totalSales, so that would subtract it twice. C4a: a partially_refunded order is a sale that is
// still counted (totalOrders), but every sale-set order enters totalSales/byPayment/dailySales
// as net_total = total - sum of its refund rows, UNCLAMPED: total for a completed order, 0 for a
// legacy full refund, and the real remainder when a refund's amount of record differs from the
// computed share (D-39). products use refunded item quantities. grossSales is unchanged.
// Cancelled rows are
// never money; status=completed empties rb (a completed order has no refund row).
// so/rb select only the columns the CTEs below use (full rows are ~800 bytes each).
// sum(dailySales[].netSales) == netSales depends on every refund row having a
// refund_business_date (the order_refunds trigger stamps it; rd skips NULL days, ragg does not).
func (r *Repo) ReportSummary(ctx context.Context, f OrderFilter) (api.ReportSummary, error) {
	var v api.ReportSummary
	raw, err := summaryJSON(ctx, r.Pool, f)
	if err != nil {
		return v, err
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		return v, fmt.Errorf("unmarshal: %w", err)
	}
	return echoSummaryWindow(v, f)
}

// summaryJSON runs reportSummarySQL with JIT off and a custom plan for this statement only
// (searchPreludeSQL in one batch). A whole-year summary is costed high enough to trigger JIT, whose
// compile time (~5 s on the load data) exceeded any gain, and pgx's cached statement would
// otherwise move to a generic plan after five runs, planned for no particular date range.
func summaryJSON(ctx context.Context, db batchSender, f OrderFilter) ([]byte, error) {
	sql, args := reportSummarySQL(f)
	return rawJSONBatch(ctx, db, searchPreludeSQL, sql, args)
}

// rawJSONBatch runs prelude and a one-row, one-column statement as one batch and returns that
// column's raw bytes (ErrNotFound when there is no row).
func rawJSONBatch(ctx context.Context, db batchSender, prelude, sql string, args []any) ([]byte, error) {
	var raw []byte
	err := pagedBatchPrelude(ctx, db, prelude, sql, args, func(rows pgx.Rows) error {
		if !rows.Next() {
			if err := rows.Err(); err != nil {
				return fmt.Errorf("query: %w", err)
			}
			return ErrNotFound
		}
		if err := rows.Scan(&raw); err != nil {
			return fmt.Errorf("scan: %w", err)
		}
		if err := rows.Err(); err != nil {
			return fmt.Errorf("query: %w", err)
		}
		return nil
	})
	return raw, err
}

// reportSummarySQL renders ReportSummary's one statement and its arguments.
func reportSummarySQL(f OrderFilter) (string, []any) {
	sf, rf := f, f
	sf.DateBasis, rf.DateBasis = "sale", "refund"
	sf.summary, rf.summary = true, true
	saleWhere, args := appendOrderWhere(sf, []any{}, false)
	saleWhere += " AND o.status IN ('completed','partially_refunded','refunded')"
	refundWhere, args := appendOrderWhere(rf, args, true)
	sale := summarySaleCTEs(f, saleWhere, &args)
	sql := fmt.Sprintf(`
WITH %[1]s,
rb AS (
  SELECT r.order_id, r.amount, r.payment_method, r.refund_business_date
  FROM orders o JOIN order_refunds r ON r.order_id = o.id %[2]s
),
ragg AS (
  SELECT COALESCE(SUM(amount),0) AS total_refunds, COUNT(DISTINCT order_id) AS refunded_orders FROM rb
),
rpay AS (
  SELECT COALESCE(json_object_agg(payment_method, s),'{}'::json) AS by_pm
  FROM (SELECT payment_method, SUM(amount) AS s FROM rb GROUP BY payment_method) t
),
prod AS (
  SELECT COALESCE(json_agg(json_build_object(
           'productId',product_id,'productName',product_name,
           'quantity',qty,'revenue',rev) ORDER BY rev DESC),'[]'::json) AS top
  FROM (SELECT pp.product_id, MIN(pp.product_name) AS product_name, SUM(pp.qty) AS qty, SUM(pp.rev) AS rev
        -- Two parts summed per product (numeric sums are exact, so this equals one sum over all
        -- lines): lines of completed sales, nearly all of them, aggregate without the refund items
        -- and so on parallel workers; lines of part-refunded sales net rq = every refund item of the
        -- line, whatever the refund day.
        FROM (SELECT it.product_id, MIN(it.product_name) AS product_name,
                     SUM(it.quantity::bigint) AS qty, SUM(it.subtotal) AS rev
                FROM %[3]s JOIN order_items it ON it.order_id = o.id
                %[4]s AND o.status = 'completed'
                GROUP BY it.product_id
              UNION ALL
              SELECT x.product_id, MIN(x.product_name), SUM(x.quantity - x.rq),
                     SUM(CASE WHEN x.rq = 0 THEN x.subtotal
                              ELSE x.subtotal * (x.quantity - x.rq) / x.quantity END)
                FROM (SELECT it.product_id, it.product_name, it.quantity, it.subtotal,
                             COALESCE(SUM(ri.quantity), 0) AS rq
                        FROM %[5]s JOIN order_items it ON it.order_id = o.id
                        LEFT JOIN order_refund_items ri ON ri.order_item_id = it.id
                        %[6]s AND o.status = 'partially_refunded'
                        GROUP BY it.id) x
                WHERE x.rq = 0 OR x.quantity > x.rq  -- a fully returned line of a part-refunded order is gone
                GROUP BY x.product_id) pp
        GROUP BY pp.product_id ORDER BY rev DESC LIMIT 10) p
),
rd AS (
  -- refundedOrders is distinct per day: summing dailySales[].refundedOrders can exceed the
  -- top-level refundedOrders when one order is refunded on two days.
  SELECT refund_business_date AS d, SUM(amount) AS r, COUNT(DISTINCT order_id) AS rn
  FROM rb WHERE refund_business_date IS NOT NULL GROUP BY refund_business_date
),
daily AS (
  SELECT COALESCE(json_agg(json_build_object(
           'date',to_char(d,'YYYY-MM-DD'),
           'sales',COALESCE(s,0),'orders',COALESCE(n,0),
           'grossSales',COALESCE(g,0),'grossOrders',COALESCE(gn,0),
           'refunds',COALESCE(r,0),'refundedOrders',COALESCE(rn,0),
           'netSales',COALESCE(g,0)-COALESCE(r,0)) ORDER BY d),'[]'::json) AS rows
  FROM (SELECT COALESCE(sd.d, rd.d) AS d, sd.s, sd.n, sd.g, sd.gn, rd.r, rd.rn
        FROM sd FULL OUTER JOIN rd ON sd.d = rd.d) x
)
SELECT json_build_object(
  'totalSales',agg.total_sales,'totalOrders',agg.total_orders,
  'grossSales',agg.gross_sales,'grossOrders',agg.gross_orders,
  'totalRefunds',ragg.total_refunds,'refundedOrders',ragg.refunded_orders,
  'netSales',agg.gross_sales-ragg.total_refunds,
  'avgOrderValue',CASE WHEN agg.total_orders>0
     THEN agg.total_sales/agg.total_orders ELSE 0 END,
  'byPaymentMethod',pay.by_pm,'grossByPaymentMethod',gpay.by_pm,
  'refundsByPaymentMethod',rpay.by_pm,
  'topProducts',prod.top,'dailySales',daily.rows)
FROM agg, ragg, pay, gpay, rpay, prod, daily`, sale.ctes, refundWhere, sale.prodSrc, sale.prodWhere,
		sale.partSrc, sale.partWhere)
	return sql, args
}

// echoSummaryWindow echoes the applied window and scope onto v; null where a side is
// unbounded / cross-outlet.
func echoSummaryWindow(v api.ReportSummary, f OrderFilter) (api.ReportSummary, error) {
	from, to := f.appliedWindow()
	v.From, v.To, v.OutletId = nullable.NewNullNullable[time.Time](), nullable.NewNullNullable[time.Time](), nullable.NewNullNullable[string]()
	v.DateFrom, v.DateTo = nullable.NewNullNullable[openapi_types.Date](), nullable.NewNullNullable[openapi_types.Date]()
	for _, b := range []struct {
		day string
		dst *nullable.Nullable[openapi_types.Date]
	}{{f.DateFrom, &v.DateFrom}, {f.DateTo, &v.DateTo}} {
		if b.day == "" {
			continue
		}
		d, err := time.Parse("2006-01-02", b.day)
		if err != nil {
			return v, err
		}
		*b.dst = nullable.NewNullableWithValue(openapi_types.Date{Time: d})
	}
	if from != nil {
		v.From = nullable.NewNullableWithValue(*from)
	}
	if to != nil {
		v.To = nullable.NewNullableWithValue(*to)
	}
	if !f.Scope.CrossAll {
		v.OutletId = nullable.NewNullableWithValue(f.Scope.OutletID)
	}
	return v, nil
}

// summarySale is the sale side of ReportSummary's statement: CTEs defining agg (totals), sd (one
// row per sale day: d, s, n, g, gn), pay and gpay (the by-method maps), and the sale rows
// topProducts reads (prodSrc, aliased o, under prodWhere; partSrc under partWhere for the part-refunded
// sales, a few of them).
type summarySale struct {
	ctes, prodSrc, prodWhere, partSrc, partWhere string
}

// summarySaleCTEs renders the sale side (C6a): wholeSaleCTEs without a method filter or under the
// `split` filter value (whole-order money), methodSaleCTEs under a method filter (D-66). A method
// filter appends its own argument for the CTE comparison.
func summarySaleCTEs(f OrderFilter, saleWhere string, args *[]any) summarySale {
	if f.isMethodLimited() {
		return methodSaleCTEs(f, saleWhere, args)
	}
	return wholeSaleCTEs(saleWhere)
}

// wholeSaleCTEs renders the sale side when every sale-set order counts whole. so is the lean sale
// set (five columns, no refund join, MATERIALIZED once) that these parts read:
//   - sd: per sale day, gross and counts; s nets the refunds of that day's sales, on any refund
//     day. That equals summing net_total = total - its refund rows per order, UNCLAMPED (C4a,
//     D-39): numeric sums are exact. agg is the sum of sd.
//   - sm: per (method, rid) sums of the payment lines (tenderlines.SetLines) and of the refunds
//     paid out, where rid is the order id of a fully refunded sale and NULL otherwise. C6a keeps a
//     per-(order, method) row when its order is completed or partially refunded, or when the row
//     nets <> 0, so only a refunded sale's rows need their own (order, method) net. A dropped row
//     nets exactly 0: pay sums every row and the condition only decides whether a method appears
//     (a fully refunded split order still keeps its +QRIS / -cash rows). gpay sums the payment lines.
//
// topProducts reads orders under saleWhere itself for the completed sales, so their join with
// order_items, the largest of the statement, runs on parallel workers (a CTE scan would keep it on
// one process); the few part-refunded sales come from so. The sale side deliberately stays on the materialised so: a parallel hash keeps its
// shared memory until the statement ends, and adding a second big one (orders x order_tenders) over
// a year of load data overflowed Docker's default 64 MB /dev/shm.
func wholeSaleCTEs(saleWhere string) summarySale {
	ctes := fmt.Sprintf(`so AS MATERIALIZED (
  SELECT o.id, o.total, o.status, o.payment_method, o.business_date
  FROM orders o %[1]s
),
sg AS (
  SELECT business_date AS d, SUM(total) AS g, COUNT(*) AS gn,
         COUNT(*) FILTER (WHERE status IN ('completed','partially_refunded')) AS n
  FROM so GROUP BY business_date
),
sr AS (
  SELECT o.business_date AS d, SUM(r.amount) AS r
  FROM so o JOIN order_refunds r ON r.order_id = o.id GROUP BY o.business_date
),
sd AS (
  SELECT sg.d, sg.g - COALESCE(sr.r, 0) AS s, sg.n, sg.g, sg.gn
  FROM sg LEFT JOIN sr ON sr.d = sg.d
),
agg AS (
  SELECT COALESCE(SUM(s),0) AS total_sales, COALESCE(SUM(n),0)::bigint AS total_orders,
         COALESCE(SUM(g),0) AS gross_sales, COALESCE(SUM(gn),0)::bigint AS gross_orders
  FROM sd
),
sm AS (
  SELECT y.method, y.rid, SUM(y.g) AS g, SUM(y.p) AS p, bool_or(y.has_line) AS has_line
  FROM (SELECT l.method, CASE WHEN l.status = 'refunded' THEN l.id END AS rid,
               SUM(l.amount) AS g, 0::numeric AS p, true AS has_line
          FROM (%[2]s) l
         GROUP BY 1, 2
        UNION ALL
        SELECT r.payment_method, CASE WHEN o.status = 'refunded' THEN o.id END, 0, SUM(r.amount), false
          FROM so o JOIN order_refunds r ON r.order_id = o.id
         GROUP BY 1, 2) y
  GROUP BY y.method, y.rid
),
pay AS (
  SELECT COALESCE(json_object_agg(payment_method, s),'{}'::json) AS by_pm
  FROM (SELECT method AS payment_method, SUM(g) - SUM(p) AS s FROM sm
        GROUP BY method HAVING bool_or(rid IS NULL OR g - p <> 0)) t
),
gpay AS (
  SELECT COALESCE(json_object_agg(payment_method, s),'{}'::json) AS by_pm
  FROM (SELECT method AS payment_method, SUM(g) AS s FROM sm GROUP BY method HAVING bool_or(has_line)) t
)`, saleWhere, tenderlines.SetLines("so", []string{"status"}))
	// The part-refunded sales are few: that branch reads so instead of scanning orders again.
	return summarySale{ctes: ctes, prodSrc: "orders o", prodWhere: saleWhere, partSrc: "so o", partWhere: "WHERE true"}
}

// methodSaleCTEs renders the sale side under a method filter (D-66).
//
//   - sb is the per-order set that totals, products and the daily series read, rebuilt from that
//     method's rows: total = the method's payment lines, net_total = those lines minus the refunds
//     paid out in that method. Every limited row nets (an order refunded in the method without ever
//     using it enters with gross 0); has_line keeps order counts, products and gross to orders that
//     used the method. topProducts reads sb's orders at full line revenue (sale lines are not
//     allocated across payments), so under a method filter it can exceed the limited totalSales;
//     documented trade-off of D-66.
//   - sbl unions the order's payment lines with its refund rows per (order, method), so a refund
//     paid out in a method the sale did not use still nets that method negative and the maps
//     keep adding up to the order. has_line marks methods that had a payment line (gross only).
//
// saleWhere is rendered once, as the MATERIALIZED base CTE so, which sbl reads for both its payment
// lines and its refund rows, so the filter scan of orders is not repeated per sbl branch. The
// payment lines come from tenderlines.SetLines (one LATERAL probe of order_tenders per sale-set
// row) instead of the per-order Lateral; SP subtest 14 gates that they agree.
func methodSaleCTEs(f OrderFilter, saleWhere string, args *[]any) summarySale {
	so := fmt.Sprintf(`so AS MATERIALIZED (
  SELECT o.id, o.total, o.status, o.payment_method, o.business_date
  FROM orders o %s
)`, saleWhere)
	*args = append(*args, f.PaymentMethod)
	n := len(*args)
	lineSrc := fmt.Sprintf("(SELECT * FROM sbl WHERE lower(btrim(payment_method)) = lower(btrim($%d))) lm", n)
	sb := fmt.Sprintf(`sb AS (
  SELECT id, status, business_date, SUM(total) AS total, SUM(net_total) AS net_total, bool_or(has_line) AS has_line
  FROM %s GROUP BY id, status, business_date
)`, lineSrc)
	rest := fmt.Sprintf(`agg AS (
  SELECT
    COALESCE(SUM(net_total),0)                                                             AS total_sales,
    COUNT(*) FILTER (WHERE has_line AND status IN ('completed','partially_refunded'))      AS total_orders,
    COALESCE(SUM(total),0)                                                                 AS gross_sales,
    COUNT(*) FILTER (WHERE has_line)                                                       AS gross_orders
  FROM sb
),
pay AS (
  -- C6a: per (order, method) rows. The row filter moved from the order to the row: a fully
  -- refunded split order keeps its +QRIS / -cash rows although its order net is 0.
  SELECT COALESCE(json_object_agg(payment_method, s),'{}'::json) AS by_pm
  FROM (SELECT payment_method, SUM(net_total) AS s FROM %[1]s
        WHERE status IN ('completed','partially_refunded') OR net_total <> 0
        GROUP BY payment_method) t
),
gpay AS (
  SELECT COALESCE(json_object_agg(payment_method, s),'{}'::json) AS by_pm
  FROM (SELECT payment_method, SUM(total) AS s FROM %[1]s WHERE has_line GROUP BY payment_method) t
),
sd AS (
  SELECT business_date AS d,
         SUM(net_total) AS s,
         COUNT(*) FILTER (WHERE has_line AND status IN ('completed','partially_refunded')) AS n,
         SUM(total) AS g, COUNT(*) FILTER (WHERE has_line) AS gn
  FROM sb GROUP BY business_date
)`, lineSrc)
	return summarySale{
		ctes:    so + ",\n" + summaryLinesCTE("so") + ",\n" + sb + ",\n" + rest,
		prodSrc: "sb o", prodWhere: "WHERE o.has_line", partSrc: "sb o", partWhere: "WHERE o.has_line",
	}
}

// summaryLinesCTE renders sbl over the materialized sale-set base CTE `base`.
func summaryLinesCTE(base string) string {
	return fmt.Sprintf(`sbl AS (
  SELECT x.id, x.status, x.business_date, x.method AS payment_method,
         SUM(x.gross) AS total, SUM(x.gross) - SUM(x.paid_out) AS net_total, bool_or(x.is_line) AS has_line
  FROM (
    SELECT l.id, l.status, l.business_date, l.method, l.amount AS gross, 0::numeric AS paid_out, true AS is_line
      FROM (%[2]s) l
    UNION ALL
    SELECT o.id, o.status, o.business_date, r.payment_method, 0, r.amount, false
      FROM %[1]s o JOIN order_refunds r ON r.order_id = o.id
  ) x GROUP BY x.id, x.status, x.business_date, x.method
)`, base, tenderlines.SetLines(base, []string{"status", "business_date"}))
}
