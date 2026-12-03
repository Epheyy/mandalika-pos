package handlers

import (
	"context"
	"fmt"
	"reflect"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/read"
)

// runPeakHours is the Jam Ramai gate (a subtest of TestReportSummaryPostgres): sales grouped by
// ISO weekday of business_date and hour slot of the capture time in the outlet zone,
// money = ReportSummary.totalSales rule (sale minus ALL its refunds, refund comes off the sale's hour).
func runPeakHours(t *testing.T, ctx context.Context, pool *pgxpool.Pool, exec func(string, ...any)) {
	const outJ = "00000000-0000-4000-8900-000000000001"
	const outM = "00000000-0000-4000-8900-000000000002"
	const cashier = "00000000-0000-4000-8900-000000000009"
	const shiftLate = "00000000-0000-4000-8902-000000000001"
	exec(`INSERT INTO outlets(id,name,timezone) VALUES($1,'PH JKT','Asia/Jakarta'),($2,'PH MKS','Asia/Makassar')`, outJ, outM)

	t.Run("peak_hours", func(t *testing.T) {
		exec(`DELETE FROM order_items`)
		exec(`DELETE FROM orders`)
		exec(`DELETE FROM shifts`)
		seq := 0
		// order inserts one sale; created is the server instant, client the device instant ("" = NULL).
		order := func(outlet, status, total, created, client string, shift any) string {
			seq++
			id := fmt.Sprintf("00000000-0000-4000-8901-%012d", seq)
			var cl any
			if client != "" {
				cl = client
			}
			exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at,client_created_at,shift_id)
			      VALUES($1,$1,$2,$2,$3,$4,'PH',$5::numeric,$5::numeric,'cash',$6,$7,$8,$9::uuid)`,
				id, fmt.Sprintf("PH-%d", seq), outlet, cashier, total, status, created, cl, shift)
			return id
		}
		// 2026-11-23 is a Monday. WIB = UTC+7, WITA = UTC+8.
		order(outJ, "completed", "100000", "2026-11-23T05:40:00Z", "2026-11-23T03:15:00Z", nil) // client 10:15 WIB, synced 12:40
		order(outM, "completed", "50000", "2026-11-23T02:00:00Z", "2026-11-23T01:30:00Z", nil)  // 09:30 WITA
		part := order(outJ, "partially_refunded", "200000", "2026-11-24T12:05:00Z", "", nil)    // 19:05 WIB Tuesday
		exec(`INSERT INTO order_refunds(order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key,refunded_at)
		      VALUES($1,$2,1,'partial',60000,60000,'cash','ph','ph-key-1','2026-11-30T17:30:00Z')`, part, outJ) // refund day 2026-12-01 WIB
		order(outJ, "refunded", "80000", "2026-11-24T12:40:00Z", "", nil)  // 19:40 WIB, trigger adds the full refund row
		order(outJ, "cancelled", "70000", "2026-11-24T12:50:00Z", "", nil) // never counted
		exec(`INSERT INTO shifts(id,outlet_id,cashier_id,cashier_name,status,opened_at,starting_cash) VALUES($1,$2,$3,'PH','open','2026-11-27T03:00:00Z',0)`, shiftLate, outJ, cashier)
		order(outJ, "completed", "30000", "2026-11-27T17:30:00Z", "", shiftLate)               // 00:30 WIB on Sat, shift day Fri
		order(outJ, "completed", "40000", "2026-11-25T07:10:00Z", "2026-11-15T04:10:00Z", nil) // 14:10 WIB; device clock 10d3h early -> ignored

		type cell struct {
			wd, slot, tx int
			net          float64
		}
		repo := read.New(pool)
		peak := func(scope read.Scope, from, to string) ([]cell, int, float64, [7]int) {
			t.Helper()
			r, err := repo.PeakHours(ctx, read.OrderFilter{Scope: scope, DateFrom: from, DateTo: to})
			if err != nil {
				t.Fatal(err)
			}
			cs := []cell{}
			for _, c := range r.Cells {
				cs = append(cs, cell{c.Weekday, c.HourSlot, c.Transactions, c.NetSales})
			}
			var wd [7]int
			if len(r.WeekdayDays) != 7 {
				t.Fatalf("weekdayDays=%v", r.WeekdayDays)
			}
			copy(wd[:], r.WeekdayDays)
			return cs, r.Transactions, r.NetSales, wd
		}
		all := read.Scope{CrossAll: true}
		cells, tx, net, wdd := peak(all, "2026-11-23", "2026-11-29")
		want := []cell{{1, 9, 1, 50000}, {1, 10, 1, 100000}, {2, 19, 1, 140000}, {3, 14, 1, 40000}, {5, 24, 1, 30000}}
		if !reflect.DeepEqual(cells, want) {
			t.Fatalf("cells=%+v want %+v", cells, want)
		}
		if tx != 5 || net != 360000 {
			t.Fatalf("totals tx=%d net=%v", tx, net)
		}
		if wdd != [7]int{1, 1, 1, 1, 1, 1, 1} {
			t.Fatalf("weekdayDays=%v", wdd)
		}
		// Totals equal ReportSummary.totalOrders / totalSales (never netSales) for the same filter.
		sum, err := repo.ReportSummary(ctx, read.OrderFilter{Scope: all, DateFrom: "2026-11-23", DateTo: "2026-11-29"})
		if err != nil {
			t.Fatal(err)
		}
		if float64(tx) != float64(sum.TotalOrders) || net != sum.TotalSales {
			t.Fatalf("peak %d/%v != summary %d/%v", tx, net, sum.TotalOrders, sum.TotalSales)
		}
		// The refund lands after the window, so the summary's netSales differs from totalSales: the
		// peak report must follow totalSales (refund comes off the sale's hour).
		if sum.NetSales == sum.TotalSales {
			t.Fatalf("fixture must separate netSales from totalSales: %v", sum.NetSales)
		}
		cells, tx, net, _ = peak(read.Scope{OutletID: outM}, "2026-11-23", "2026-11-29")
		if !reflect.DeepEqual(cells, []cell{{1, 9, 1, 50000}}) || tx != 1 || net != 50000 {
			t.Fatalf("MKS scope: %+v %d %v", cells, tx, net)
		}
		cells, tx, net, _ = peak(all, "2026-12-07", "2026-12-13")
		if len(cells) != 0 || tx != 0 || net != 0 {
			t.Fatalf("empty window: %+v %d %v", cells, tx, net)
		}
	})
}
