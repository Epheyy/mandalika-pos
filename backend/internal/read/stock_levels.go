package read

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Stok rendah / Stok berlebih (inventory min/max). The keys, on-hand, in-transit and sales come from
// StockHealth and are never recomputed here (R5: a key with no stock row has no PAR and no sales, so an
// outstanding request on it is ignored). This file adds the per-key PAR/Maks, the outstanding "Diminta"
// quantity, the per-outlet lead time and ComputeLevels, then filters, sorts and pages the result.

// LevelsKind selects the list.
type LevelsKind string

const (
	LevelsLow  LevelsKind = "low"
	LevelsOver LevelsKind = "over"
)

// LevelsQuery selects the outlets (as HealthQuery does) and the list.
type LevelsQuery struct {
	OutletID   string
	AllOutlets bool
	Kind       LevelsKind
	Now        time.Time
	Search     string
	Offset     int
	Limit      *int // nil = all rows
}

// LevelRow is one listed variant of one outlet.
type LevelRow struct {
	HealthRow
	ParLevel, MaxLevel *int
	Outstanding        int
	LeadTimeDays       int
	Levels             Levels
	DaysOfInventory    *int
}

// LevelsSummary totals the rows of every page.
type LevelsSummary struct{ Variants, Outlets, SaranUnits int }

const (
	levelOutletCond = `CASE WHEN $1::bool THEN ou.is_active ELSE ou.id = $2::uuid END`

	// Per outlet: its lead time (or the company default) and the company cover and safety days.
	levelSettingsSQL = `
SELECT ou.id::text, COALESCE(ou.lead_time_days, s.lead_time_days), s.cover_days, s.safety_days
FROM outlets ou CROSS JOIN app_settings s
WHERE s.id = 1 AND ` + levelOutletCond

	levelParMaxSQL = `
SELECT v.outlet_id::text, v.product_id::text, v.variant_size, v.par_level, v.max_level
FROM outlets ou JOIN outlet_variant_stock v ON v.outlet_id = ou.id
WHERE (v.par_level IS NOT NULL OR v.max_level IS NOT NULL) AND ` + levelOutletCond

	// Units asked for and not yet in transit, each counted once: a submitted or approved request; a draft
	// transfer into the outlet (a fulfilled request's draft, or a hand-made one); a fulfilled request whose
	// linked transfer was cancelled (it waits to be fulfilled again). A fulfilled request whose transfer is
	// a draft is counted by the draft, never by the request; once the transfer is in transit it is slice 1's
	// in-transit quantity, and once completed it is on hand.
	levelOutstandingSQL = `
WITH o AS (SELECT ou.id FROM outlets ou WHERE ` + levelOutletCond + `)
SELECT x.outlet_id::text, x.product_id::text, x.variant_size, sum(x.qty)::int FROM (
  SELECT q.outlet_id, i.product_id, i.variant_size, COALESCE(i.approved_qty, i.requested_qty) AS qty
  FROM stock_requisitions q JOIN stock_requisition_items i ON i.requisition_id = q.id
  WHERE q.status IN ('submitted','approved') AND q.outlet_id IN (SELECT id FROM o)
  UNION ALL
  SELECT t.dest_outlet_id, ti.product_id, ti.variant_size, ti.sent_qty
  FROM transfers t JOIN transfer_items ti ON ti.transfer_id = t.id
  WHERE t.status = 'draft' AND t.dest_outlet_id IN (SELECT id FROM o)
  UNION ALL
  SELECT q.outlet_id, i.product_id, i.variant_size, COALESCE(i.approved_qty, 0)
  FROM stock_requisitions q
  JOIN transfers t ON t.id = q.transfer_id AND t.status = 'cancelled'
  JOIN stock_requisition_items i ON i.requisition_id = q.id
  WHERE q.status = 'fulfilled' AND q.outlet_id IN (SELECT id FROM o)
) x GROUP BY 1, 2, 3`
)

type outletLevelSettings struct{ lead, cover, safety int }

type levelInputs struct {
	settings    map[string]outletLevelSettings
	par, max    map[[3]string]*int
	outstanding map[[3]string]int
}

// readLevelInputs reads the three inputs in one round trip (JIT off, custom plans: the same reasons as StockHealth).
func readLevelInputs(ctx context.Context, db batchSender, allOutlets bool, outlet *string) (levelInputs, error) {
	in := levelInputs{settings: map[string]outletLevelSettings{}, par: map[[3]string]*int{}, max: map[[3]string]*int{}, outstanding: map[[3]string]int{}}
	b := &pgx.Batch{}
	b.Queue(searchPreludeSQL)
	for _, sql := range []string{levelSettingsSQL, levelParMaxSQL, levelOutstandingSQL} {
		b.Queue(sql, allOutlets, outlet)
	}
	br := db.SendBatch(ctx, b)
	defer br.Close()
	if _, err := br.Exec(); err != nil {
		return in, fmt.Errorf("prelude: %w", err)
	}
	rows, err := br.Query()
	if err != nil {
		return in, fmt.Errorf("level settings: %w", err)
	}
	for rows.Next() {
		var id string
		var s outletLevelSettings
		if err := rows.Scan(&id, &s.lead, &s.cover, &s.safety); err != nil {
			rows.Close()
			return in, fmt.Errorf("level settings scan: %w", err)
		}
		in.settings[id] = s
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return in, fmt.Errorf("level settings: %w", err)
	}
	if rows, err = br.Query(); err != nil {
		return in, fmt.Errorf("level par/max: %w", err)
	}
	for rows.Next() {
		var o, p, size string
		var par, max *int
		if err := rows.Scan(&o, &p, &size, &par, &max); err != nil {
			rows.Close()
			return in, fmt.Errorf("level par/max scan: %w", err)
		}
		in.par[[3]string{o, p, size}], in.max[[3]string{o, p, size}] = par, max
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return in, fmt.Errorf("level par/max: %w", err)
	}
	if rows, err = br.Query(); err != nil {
		return in, fmt.Errorf("level outstanding: %w", err)
	}
	for rows.Next() {
		var o, p, size string
		var qty int
		if err := rows.Scan(&o, &p, &size, &qty); err != nil {
			rows.Close()
			return in, fmt.Errorf("level outstanding scan: %w", err)
		}
		in.outstanding[[3]string{o, p, size}] = qty
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return in, fmt.Errorf("level outstanding: %w", err)
	}
	return in, nil
}

// less orders rows (R4): low by days of inventory ascending (no sales last), then Saran descending; over by
// Lebih descending; both then by outlet name, product name, size and product id.
func (k LevelsKind) less(a, b *LevelRow) bool {
	if k == LevelsOver {
		if a.Levels.Over != b.Levels.Over {
			return a.Levels.Over > b.Levels.Over
		}
	} else {
		switch ad, bd := a.DaysOfInventory, b.DaysOfInventory; {
		case (ad == nil) != (bd == nil):
			return ad != nil
		case ad != nil && *ad != *bd:
			return *ad < *bd
		}
		if a.Levels.Saran != b.Levels.Saran {
			return a.Levels.Saran > b.Levels.Saran
		}
	}
	if a.OutletName != b.OutletName {
		return a.OutletName < b.OutletName
	}
	if a.ProductName != b.ProductName {
		return a.ProductName < b.ProductName
	}
	if a.VariantSize != b.VariantSize {
		return a.VariantSize < b.VariantSize
	}
	return a.ProductID < b.ProductID
}

// StockLevels returns the page of the low or over list, the number of matching rows over all pages and their totals.
func (r *Repo) StockLevels(ctx context.Context, q LevelsQuery) (rows []LevelRow, total int, sum LevelsSummary, err error) {
	if q.Kind != LevelsLow && q.Kind != LevelsOver {
		return nil, 0, sum, errors.New("stock levels: kind must be low or over")
	}
	var outlet *string
	if !q.AllOutlets {
		if _, perr := uuid.Parse(q.OutletID); perr != nil {
			return nil, 0, sum, errors.New("stock levels: an outlet id or an explicit all-outlets read is required")
		}
		outlet = &q.OutletID
	}
	// One snapshot for both reads: a transfer sent between them would otherwise be in neither in transit (read
	// before) nor Diminta (its draft gone after), and Saran would suggest it again.
	tx, err := r.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, 0, sum, fmt.Errorf("stock levels: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // read-only; nothing to undo
	health, _, _, err := r.stockHealth(ctx, tx, HealthQuery{OutletID: q.OutletID, AllOutlets: q.AllOutlets, DeadDays: 90, Now: q.Now, Search: q.Search, SkipProbes: true, OverMaxOnly: q.Kind == LevelsOver})
	if err != nil {
		return nil, 0, sum, err
	}
	in, err := readLevelInputs(ctx, tx, q.AllOutlets, outlet)
	if err != nil {
		return nil, 0, sum, fmt.Errorf("stock levels: %w", err)
	}
	kept := make([]LevelRow, 0, len(health))
	for _, h := range health {
		s, ok := in.settings[h.OutletID]
		if !ok {
			continue
		}
		key := [3]string{h.OutletID, h.ProductID, h.VariantSize}
		row := LevelRow{HealthRow: h, ParLevel: in.par[key], MaxLevel: in.max[key], Outstanding: in.outstanding[key], LeadTimeDays: s.lead}
		row.Levels = ComputeLevels(LevelInput{
			Stock: h.Stock, InTransit: h.InTransit, Outstanding: row.Outstanding, SoldLast30: h.SoldLast30, SellingDays: h.SellingDays,
			Par: row.ParLevel, Max: row.MaxLevel, LeadDays: s.lead, CoverDays: s.cover, SafetyDays: s.safety,
		})
		if (q.Kind == LevelsLow && !row.Levels.Low) || (q.Kind == LevelsOver && row.Levels.Over == 0) {
			continue
		}
		row.DaysOfInventory = DaysOfInventory(h.Stock, h.SoldLast30, h.SellingDays)
		kept = append(kept, row)
	}
	sort.Slice(kept, func(i, j int) bool { return q.Kind.less(&kept[i], &kept[j]) })
	outlets := map[string]bool{}
	for i := range kept {
		outlets[kept[i].OutletID] = true
		sum.SaranUnits += kept[i].Levels.Saran
	}
	sum.Variants, sum.Outlets = len(kept), len(outlets)
	off := min(max(q.Offset, 0), len(kept)) // a negative offset is 0
	end := len(kept)
	if q.Limit != nil && off+max(*q.Limit, 0) < end { // a negative limit is 0: no rows
		end = off + max(*q.Limit, 0)
	}
	return append([]LevelRow{}, kept[off:end]...), len(kept), sum, nil
}
