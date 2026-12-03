package read

import (
	"context"
	"fmt"
	"time"
)

// PeakHoursCell and PeakHoursReport mirror the OpenAPI schemas of the same name field for field.
// oapi-codegen prunes schemas no operation references, so internal/api had no such types when this
// file landed; the handler converts cell by cell with api.PeakHoursCell(c) (identical fields).
type PeakHoursCell struct {
	Weekday      int     `json:"weekday"`
	HourSlot     int     `json:"hourSlot"`
	Transactions int     `json:"transactions"`
	NetSales     float64 `json:"netSales"`
}

type PeakHoursReport struct {
	Cells        []PeakHoursCell `json:"cells"`
	WeekdayDays  []int           `json:"weekdayDays"`
	Transactions int             `json:"transactions"`
	NetSales     float64         `json:"netSales"`
}

// WeekdayOccurrences counts how many of each ISO weekday (index 0 = Senin .. 6 = Minggu) fall in
// the inclusive range of business days dateFrom..dateTo (YYYY-MM-DD).
func WeekdayOccurrences(dateFrom, dateTo string) ([7]int, error) {
	var out [7]int
	from, err := time.Parse("2006-01-02", dateFrom)
	if err != nil {
		return out, fmt.Errorf("weekday occurrences from: %w", err)
	}
	to, err := time.Parse("2006-01-02", dateTo)
	if err != nil {
		return out, fmt.Errorf("weekday occurrences to: %w", err)
	}
	if to.Before(from) {
		return out, fmt.Errorf("weekday occurrences: %s is before %s", dateTo, dateFrom)
	}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		out[(int(d.Weekday())+6)%7]++
	}
	return out, nil
}

// PeakHours groups the sale set (completed, partially_refunded, refunded; business_date and outlet
// scope from the filter, like SalesPerformance) by the ISO weekday of the sale's business_date and
// the hour slot of its capture time in the outlet's current zone (Jam Ramai).
//
// Money is the ReportSummary totalSales rule, not its netSales: each sale's net is its total minus
// ALL its order_refunds rows whatever day they were refunded, so a refund comes off the hour of the
// sale. Transactions count completed and partially_refunded sales. Capture time is the device time
// when it lies in [created_at - 7 days, created_at + 5 minutes], else created_at (migration 0059's
// order_business_date rule). slot = local hour, +24 when the capture falls on the day after the
// business day (a shift still open past midnight), capped at 47 so a long-open shift stays on the
// grid. Only non-empty cells are returned.
//
// Only f.Scope, f.DateFrom and f.DateTo are honoured: PaymentMethod, Status and Q would change the
// sale set, so they are dropped on purpose (the report totals must equal ReportSummary's
// totalOrders / totalSales for the same range and scope). The report totals come from SQL numeric
// sums (a GROUPING SETS grand-total row), not from adding the float64 cells in Go.
func (r *Repo) PeakHours(ctx context.Context, f OrderFilter) (PeakHoursReport, error) {
	f = OrderFilter{Scope: f.Scope, DateFrom: f.DateFrom, DateTo: f.DateTo}
	out := PeakHoursReport{Cells: []PeakHoursCell{}, WeekdayDays: make([]int, 7)}
	days, err := WeekdayOccurrences(f.DateFrom, f.DateTo)
	if err != nil {
		return out, err
	}
	copy(out.WeekdayDays, days[:])

	sf := f
	sf.DateBasis = "sale"
	where, args := appendOrderWhere(sf, []any{}, false)
	where += " AND o.status IN ('completed','partially_refunded','refunded')"
	rows, err := r.Pool.Query(ctx, fmt.Sprintf(`
WITH sb AS (
  SELECT o.status, o.business_date, ou.timezone,
         o.total - COALESCE(rs.refunded, 0) AS net_total,
         CASE WHEN o.client_created_at >= o.created_at - interval '7 days'
               AND o.client_created_at <= o.created_at + interval '5 minutes'
              THEN o.client_created_at ELSE o.created_at END AS cap
  FROM orders o
  JOIN outlets ou ON ou.id = o.outlet_id
  LEFT JOIN (SELECT r.order_id, SUM(r.amount) AS refunded FROM order_refunds r
             WHERE r.order_id IN (SELECT o.id FROM orders o %[1]s) GROUP BY r.order_id) rs ON rs.order_id = o.id
  %[1]s
),
loc AS (
  SELECT status, net_total, business_date, cap AT TIME ZONE timezone AS lt FROM sb
)
SELECT wd, slot,
       COUNT(*) FILTER (WHERE status IN ('completed','partially_refunded')) AS txns,
       COALESCE(SUM(net_total), 0)::float8 AS net
FROM (SELECT extract(isodow FROM business_date)::int AS wd,
             (extract(hour FROM lt) + 24 * LEAST(1, GREATEST(0, lt::date - business_date)))::int AS slot,
             status, net_total
      FROM loc) x
GROUP BY GROUPING SETS ((wd, slot), ())
ORDER BY wd, slot`, where), args...)
	if err != nil {
		return out, fmt.Errorf("peak hours: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var wd, slot *int
		var c PeakHoursCell
		if err := rows.Scan(&wd, &slot, &c.Transactions, &c.NetSales); err != nil {
			return out, fmt.Errorf("peak hours scan: %w", err)
		}
		if wd == nil || slot == nil { // the () grand-total row
			out.Transactions, out.NetSales = c.Transactions, c.NetSales
			continue
		}
		c.Weekday, c.HourSlot = *wd, *slot
		out.Cells = append(out.Cells, c)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	return out, nil
}
