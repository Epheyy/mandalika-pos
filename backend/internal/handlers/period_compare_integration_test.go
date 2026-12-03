package handlers

import (
	"context"
	"fmt"
	"reflect"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/read"
)

// runPeriodCompare is the Bandingkan Periode read gate (a subtest of TestReportSummaryPostgres):
// each period's net sales = ReportSummary.netSales (gross of the sale set minus refunds bound on the
// REFUND day, attributed to the sale's outlet) and transactions = totalOrders.
func runPeriodCompare(t *testing.T, ctx context.Context, pool *pgxpool.Pool, secret []byte, exec func(string, ...any)) {
	_ = secret
	const outJ = "00000000-0000-4000-8a00-000000000001"
	const outM = "00000000-0000-4000-8a00-000000000002"
	const cashier = "00000000-0000-4000-8a00-000000000009"
	const p1 = "00000000-0000-4000-8a00-0000000000a1"
	const p2 = "00000000-0000-4000-8a00-0000000000a2"
	const p3 = "00000000-0000-4000-8a00-0000000000a3"
	exec(`INSERT INTO outlets(id,name,timezone) VALUES($1,'PC JKT','Asia/Jakarta'),($2,'PC MKS','Asia/Makassar')`, outJ, outM)

	t.Run("period_compare", func(t *testing.T) {
		exec(`DELETE FROM order_items`)
		exec(`DELETE FROM orders`)
		seq := 0
		// order inserts one sale plus one line; created is the server instant (local midday of the day).
		// itemID is explicit so a refund-item row can reference the line.
		order := func(outlet, status, total, created, product, name string, qty int, refundedAt any) (orderID, itemID string) {
			seq++
			orderID = fmt.Sprintf("00000000-0000-4000-8a01-%012d", seq)
			itemID = fmt.Sprintf("00000000-0000-4000-8a02-%012d", seq)
			exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at,refunded_at)
			      VALUES($1,$1,$2,$2,$3,$4,'PC',$5::numeric,$5::numeric,'cash',$6,$7,$8::timestamptz)`,
				orderID, fmt.Sprintf("PC-%d", seq), outlet, cashier, total, status, created, refundedAt)
			exec(`INSERT INTO order_items(id,order_id,product_id,product_name,variant_size,price,quantity,subtotal,line_no,net_amount)
			      VALUES($1,$2,$3,$4,'M',$5::numeric/$6,$6,$5::numeric,1,$5::numeric)`, itemID, orderID, product, name, total, qty)
			return orderID, itemID
		}
		// refund inserts a manual partial refund of one unit on the line; the refund row's outlet is explicit.
		refund := func(n int, orderID, itemID, refundOutlet, amount, at string) {
			rid := fmt.Sprintf("00000000-0000-4000-8a03-%012d", n)
			exec(`INSERT INTO order_refunds(id,order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key,refunded_at)
			      VALUES($1,$2,$3,1,'partial',$4::numeric,$4::numeric,'cash','pc',$5,$6)`, rid, orderID, refundOutlet, amount, fmt.Sprintf("pc-key-%d", n), at)
			exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,1,$3::numeric,false)`, rid, itemID, amount)
		}
		// JKT midday = 05:00Z (WIB), MKS midday = 04:00Z (WITA).
		order(outJ, "completed", "100000", "2026-11-23T05:00:00Z", p1, "Parfum A", 2, nil)
		order(outM, "completed", "50000", "2026-11-24T04:00:00Z", p2, "Parfum B", 1, nil)
		part3, item3 := order(outJ, "partially_refunded", "200000", "2026-11-24T05:00:00Z", p1, "Parfum A", 4, nil)
		refund(1, part3, item3, outJ, "50000", "2026-11-30T17:30:00Z") // refund day 2026-12-01, outside both periods
		full4, _ := order(outJ, "refunded", "80000", "2026-11-25T05:00:00Z", p3, "Parfum C", 1, "2026-11-25T05:00:00Z")
		order(outJ, "cancelled", "70000", "2026-11-25T05:00:00Z", p1, "Parfum A", 1, nil)
		order(outJ, "completed", "120000", "2026-11-17T05:00:00Z", p1, "Parfum A", 2, nil)
		part7, item7 := order(outJ, "partially_refunded", "90000", "2026-11-18T05:00:00Z", p3, "Parfum C", 3, nil)
		refund(2, part7, item7, outM, "30000", "2026-11-26T04:00:00Z") // cross-outlet return, refund day 11-26 (in A)

		repo := read.New(pool)
		all := read.Scope{CrossAll: true}
		mks := read.Scope{OutletID: outM}
		type figs struct {
			net     float64
			tx, it  int
			outlets []read.PeriodOutletFigures
			prods   []read.PeriodProductFigures
		}
		get := func(scope read.Scope, from, to string) read.PeriodFigures {
			t.Helper()
			v, err := repo.PeriodFigures(ctx, scope, from, to)
			if err != nil {
				t.Fatal(err)
			}
			if v.Outlets == nil || v.Products == nil {
				t.Fatalf("nil slices: %+v", v)
			}
			return v
		}
		check := func(name string, got read.PeriodFigures, w figs) {
			t.Helper()
			if got.NetSales != w.net || got.Transactions != w.tx || got.ItemsSold != w.it {
				t.Fatalf("%s totals net=%v tx=%d items=%d want %v/%d/%d", name, got.NetSales, got.Transactions, got.ItemsSold, w.net, w.tx, w.it)
			}
			if !reflect.DeepEqual(got.Outlets, w.outlets) {
				t.Fatalf("%s outlets=%+v want %+v", name, got.Outlets, w.outlets)
			}
			if !reflect.DeepEqual(got.Products, w.prods) {
				t.Fatalf("%s products=%+v want %+v", name, got.Products, w.prods)
			}
		}
		oJ := func(net float64, tx int) read.PeriodOutletFigures {
			return read.PeriodOutletFigures{OutletID: outJ, OutletName: "PC JKT", NetSales: net, Transactions: tx}
		}
		oM := func(net float64, tx int) read.PeriodOutletFigures {
			return read.PeriodOutletFigures{OutletID: outM, OutletName: "PC MKS", NetSales: net, Transactions: tx}
		}
		prod := func(id, name string, q int, rev float64) read.PeriodProductFigures {
			return read.PeriodProductFigures{ProductID: id, ProductName: name, Quantity: q, Revenue: rev}
		}

		var day string
		if err := pool.QueryRow(ctx, `SELECT refund_business_date::text FROM order_refunds WHERE order_id=$1`, full4).Scan(&day); err != nil {
			t.Fatal(err)
		}
		if day != "2026-11-25" {
			t.Fatalf("sale 4 refund_business_date=%s want 2026-11-25 (set orders.refunded_at in the fixture)", day)
		}

		const aFrom, aTo, bFrom, bTo = "2026-11-23", "2026-11-29", "2026-11-16", "2026-11-22"
		a, b := get(all, aFrom, aTo), get(all, bFrom, bTo)
		check("A all", a, figs{320000, 3, 6, []read.PeriodOutletFigures{oJ(270000, 2), oM(50000, 1)},
			[]read.PeriodProductFigures{prod(p1, "Parfum A", 5, 250000), prod(p2, "Parfum B", 1, 50000)}})
		check("B all", b, figs{210000, 2, 4, []read.PeriodOutletFigures{oJ(210000, 2)},
			[]read.PeriodProductFigures{prod(p1, "Parfum A", 2, 120000), prod(p3, "Parfum C", 2, 60000)}})

		// Parity with Ringkasan: period and per-outlet nets/transactions equal ReportSummary for the same filter.
		parity := func(name string, scope read.Scope, from, to string, net float64, tx int) {
			t.Helper()
			sum, err := repo.ReportSummary(ctx, read.OrderFilter{Scope: scope, DateFrom: from, DateTo: to})
			if err != nil {
				t.Fatal(err)
			}
			if sum.NetSales != net || float64(sum.TotalOrders) != float64(tx) {
				t.Fatalf("%s: summary net=%v orders=%d, ours %v/%d", name, sum.NetSales, sum.TotalOrders, net, tx)
			}
		}
		parity("A", all, aFrom, aTo, a.NetSales, a.Transactions)
		parity("B", all, bFrom, bTo, b.NetSales, b.Transactions)
		for _, o := range a.Outlets {
			parity("A "+o.OutletName, read.Scope{OutletID: o.OutletID}, aFrom, aTo, o.NetSales, o.Transactions)
		}
		for _, o := range b.Outlets {
			parity("B "+o.OutletName, read.Scope{OutletID: o.OutletID}, bFrom, bTo, o.NetSales, o.Transactions)
		}
		// Pin the refund-day rule: totalSales (sale minus its own refunds) differs from our net.
		sumA, err := repo.ReportSummary(ctx, read.OrderFilter{Scope: all, DateFrom: aFrom, DateTo: aTo})
		if err != nil {
			t.Fatal(err)
		}
		if sumA.TotalSales == a.NetSales || sumA.TotalSales != 300000 {
			t.Fatalf("A totalSales=%v want 300000 and != net %v", sumA.TotalSales, a.NetSales)
		}

		check("A mks", get(mks, aFrom, aTo), figs{50000, 1, 1, []read.PeriodOutletFigures{oM(50000, 1)},
			[]read.PeriodProductFigures{prod(p2, "Parfum B", 1, 50000)}})
		check("B mks", get(mks, bFrom, bTo), figs{0, 0, 0, []read.PeriodOutletFigures{}, []read.PeriodProductFigures{}})
		// Refund-only window: refund #1 lands on 2026-12-01 with no sale in that window, so the outlet
		// has a refunds side but no sales side (FULL OUTER JOIN) and a negative net.
		var rday string
		if err := pool.QueryRow(ctx, `SELECT refund_business_date::text FROM order_refunds WHERE order_id=$1`, part3).Scan(&rday); err != nil {
			t.Fatal(err)
		}
		if rday != "2026-12-01" {
			t.Fatalf("refund #1 refund_business_date=%s want 2026-12-01", rday)
		}
		ro := get(all, "2026-12-01", "2026-12-01")
		check("refund only", ro, figs{-50000, 0, 0, []read.PeriodOutletFigures{oJ(-50000, 0)}, []read.PeriodProductFigures{}})
		parity("refund only", all, "2026-12-01", "2026-12-01", ro.NetSales, ro.Transactions)
		for _, o := range ro.Outlets {
			parity("refund only "+o.OutletName, read.Scope{OutletID: o.OutletID}, "2026-12-01", "2026-12-01", o.NetSales, o.Transactions)
		}
		check("future", get(all, "2026-12-07", "2026-12-13"), figs{0, 0, 0, []read.PeriodOutletFigures{}, []read.PeriodProductFigures{}})
	})
}
