package read

import (
	"context"
	"fmt"
	"sort"
)

// PeriodOutletFigures, PeriodProductFigures and PeriodFigures are one period's figures for the
// Bandingkan Periode report. Go-local like PeakHoursReport; the handler converts them into the API
// response types.
type PeriodOutletFigures struct {
	OutletID     string  `json:"outletId"`
	OutletName   string  `json:"outletName"`
	NetSales     float64 `json:"netSales"`
	Transactions int     `json:"transactions"`
}

type PeriodProductFigures struct {
	ProductID   string  `json:"productId"`
	ProductName string  `json:"productName"`
	Quantity    int     `json:"quantity"`
	Revenue     float64 `json:"revenue"`
}

type PeriodFigures struct {
	NetSales     float64                `json:"netSales"`
	Transactions int                    `json:"transactions"`
	ItemsSold    int                    `json:"itemsSold"`
	Outlets      []PeriodOutletFigures  `json:"outlets"`
	Products     []PeriodProductFigures `json:"products"`
}

// PeriodFigures reads one period (business days dateFrom..dateTo, YYYY-MM-DD) with Ringkasan's own
// rules, so each period's totals equal ReportSummary.netSales / totalOrders for the same range and
// scope. An empty dateFrom or dateTo means unbounded on that side, so callers must validate both
// dates first (the handler does).
//
// Net sales = gross of the sale set (completed, partially_refunded, refunded; business_date in the
// period) minus every refund whose refund_business_date is in the period, whichever period the sale
// belongs to: a refund comes off the day it was refunded. This is the refund-day rule of
// ReportSummary.netSales and differs on purpose from Jam Ramai, which keeps a refund on the sale's
// hour (totalSales). The refund set is attributed to the SALE's outlet (o.outlet_id), never
// r.outlet_id: on a cross-outlet return (A18) r.outlet_id is the returning outlet, while Ringkasan
// scopes the refund by its order. Transactions count completed and partially_refunded sales.
// Products follow ReportSummary's prod rule without the top-10 limit (line subtotal pro-rated by the
// units refunded, a fully returned line of a part-refunded sale left out); itemsSold is the sum of
// those quantities. Only scope and dates are honoured. Totals are SQL numeric sums, not Go float sums.
// The SQL keeps no materialised sale set and pre-aggregates refunded units only for the lines of
// partially refunded sales in the period, so the large scans (orders, order_items) can run in parallel.
func (r *Repo) PeriodFigures(ctx context.Context, scope Scope, dateFrom, dateTo string) (PeriodFigures, error) {
	f := OrderFilter{Scope: scope, DateFrom: dateFrom, DateTo: dateTo}
	sf, rf := f, f
	sf.DateBasis, rf.DateBasis = "sale", "refund"
	saleWhere, args := appendOrderWhere(sf, []any{}, false)
	saleWhere += " AND o.status IN ('completed','partially_refunded','refunded')"
	refundWhere, args := appendOrderWhere(rf, args, true)
	sql := fmt.Sprintf(`
WITH og AS (
  SELECT o.outlet_id, SUM(o.total) AS gross,
         COUNT(*) FILTER (WHERE o.status IN ('completed','partially_refunded')) AS txns
  FROM orders o %[1]s
  GROUP BY o.outlet_id
),
orf AS (
  SELECT o.outlet_id, SUM(r.amount) AS refunded
  FROM orders o JOIN order_refunds r ON r.order_id = o.id %[2]s
  GROUP BY o.outlet_id
),
oc AS (
  SELECT ou.id AS outlet_id, ou.name AS outlet_name,
         COALESCE(g.gross, 0) - COALESCE(rf.refunded, 0) AS net,
         COALESCE(g.txns, 0) AS txns
  FROM og g FULL OUTER JOIN orf rf ON rf.outlet_id = g.outlet_id
  JOIN outlets ou ON ou.id = COALESCE(g.outlet_id, rf.outlet_id)
),
prod AS (
  SELECT x.product_id, MIN(x.product_name) AS product_name,
         SUM(x.quantity - x.rq) AS qty,
         SUM(CASE WHEN x.rq = 0 THEN x.subtotal
                  ELSE x.subtotal * (x.quantity - x.rq) / x.quantity END) AS rev
  FROM (SELECT it.product_id, it.product_name, it.quantity, it.subtotal, COALESCE(rr.rq, 0) AS rq
        FROM order_items it JOIN orders o ON o.id = it.order_id
        LEFT JOIN (SELECT ri.order_item_id, SUM(ri.quantity) AS rq
                   FROM order_refund_items ri
                   WHERE ri.order_item_id IN (SELECT it2.id FROM order_items it2 JOIN orders o ON o.id = it2.order_id
                                              %[1]s AND o.status = 'partially_refunded')
                   GROUP BY ri.order_item_id) rr
          ON rr.order_item_id = it.id AND o.status = 'partially_refunded'
        %[1]s AND o.status IN ('completed','partially_refunded')) x
  WHERE x.rq = 0 OR x.quantity > x.rq
  GROUP BY x.product_id
)
SELECT json_build_object(
  'netSales', (SELECT COALESCE(SUM(gross), 0) FROM og) - (SELECT COALESCE(SUM(refunded), 0) FROM orf),
  'transactions', (SELECT COALESCE(SUM(txns), 0) FROM og),
  'itemsSold', (SELECT COALESCE(SUM(qty), 0) FROM prod),
  'outlets', (SELECT COALESCE(json_agg(json_build_object(
                'outletId', outlet_id, 'outletName', outlet_name,
                'netSales', net, 'transactions', txns) ORDER BY net DESC, outlet_name), '[]'::json) FROM oc),
  'products', (SELECT COALESCE(json_agg(json_build_object(
                'productId', product_id, 'productName', product_name,
                'quantity', qty, 'revenue', rev) ORDER BY rev DESC, product_name), '[]'::json) FROM prod))`,
		saleWhere, refundWhere)
	v, err := oneJSON[PeriodFigures](ctx, r.Pool, sql, args...)
	if err != nil {
		return v, fmt.Errorf("period figures: %w", err)
	}
	if v.Outlets == nil {
		v.Outlets = []PeriodOutletFigures{}
	}
	if v.Products == nil {
		v.Products = []PeriodProductFigures{}
	}
	return v, nil
}

// PeriodCompareOutlet and PeriodCompareProduct are one row of the comparison: the same outlet or
// product in period A and period B, zeros where it had no activity.
type PeriodCompareOutlet struct {
	OutletID, OutletName         string
	NetSalesA, NetSalesB         float64
	TransactionsA, TransactionsB int
}

type PeriodCompareProduct struct {
	ProductID, ProductName string
	QuantityA, QuantityB   int
	RevenueA, RevenueB     float64
}

// MergePeriodCompare joins two periods' outlets and products by id (union, zeros on the missing
// side). The name comes from A when the id is in A, else from B. Outlets are ordered by NetSalesA
// desc, NetSalesB desc, name; products by RevenueA desc, RevenueB desc, name. Slices are never nil.
func MergePeriodCompare(a, b PeriodFigures) ([]PeriodCompareOutlet, []PeriodCompareProduct) {
	outlets := []PeriodCompareOutlet{}
	oi := map[string]int{}
	for _, o := range a.Outlets {
		oi[o.OutletID] = len(outlets)
		outlets = append(outlets, PeriodCompareOutlet{OutletID: o.OutletID, OutletName: o.OutletName, NetSalesA: o.NetSales, TransactionsA: o.Transactions})
	}
	for _, o := range b.Outlets {
		if i, ok := oi[o.OutletID]; ok {
			outlets[i].NetSalesB, outlets[i].TransactionsB = o.NetSales, o.Transactions
			continue
		}
		oi[o.OutletID] = len(outlets)
		outlets = append(outlets, PeriodCompareOutlet{OutletID: o.OutletID, OutletName: o.OutletName, NetSalesB: o.NetSales, TransactionsB: o.Transactions})
	}
	sort.SliceStable(outlets, func(i, j int) bool {
		x, y := outlets[i], outlets[j]
		if x.NetSalesA != y.NetSalesA {
			return x.NetSalesA > y.NetSalesA
		}
		if x.NetSalesB != y.NetSalesB {
			return x.NetSalesB > y.NetSalesB
		}
		return x.OutletName < y.OutletName
	})

	products := []PeriodCompareProduct{}
	pi := map[string]int{}
	for _, p := range a.Products {
		pi[p.ProductID] = len(products)
		products = append(products, PeriodCompareProduct{ProductID: p.ProductID, ProductName: p.ProductName, QuantityA: p.Quantity, RevenueA: p.Revenue})
	}
	for _, p := range b.Products {
		if i, ok := pi[p.ProductID]; ok {
			products[i].QuantityB, products[i].RevenueB = p.Quantity, p.Revenue
			continue
		}
		pi[p.ProductID] = len(products)
		products = append(products, PeriodCompareProduct{ProductID: p.ProductID, ProductName: p.ProductName, QuantityB: p.Quantity, RevenueB: p.Revenue})
	}
	sort.SliceStable(products, func(i, j int) bool {
		x, y := products[i], products[j]
		if x.RevenueA != y.RevenueA {
			return x.RevenueA > y.RevenueA
		}
		if x.RevenueB != y.RevenueB {
			return x.RevenueB > y.RevenueB
		}
		return x.ProductName < y.ProductName
	})
	return outlets, products
}
