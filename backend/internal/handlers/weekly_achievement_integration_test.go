package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
)

// Pencapaian Mingguan read gate (opt-in fresh synthetic cluster, port 26495, prefix WA): bottles per
// outlet and business day for one month, the start date, today/todayClosed, unclassified sizes and the
// stored target. Every subtest clears orders and shifts first and sets its own preconditions.
func TestWeeklyAchievementPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "WA", 26495)
	const (
		outA    = "00000000-0000-4000-8f30-000000000001"
		outB    = "00000000-0000-4000-8f30-000000000002"
		outC    = "00000000-0000-4000-8f30-000000000003"
		cashier = "00000000-0000-4000-8f30-000000000011"
	)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO outlets(id,name,timezone) VALUES
	  ($1,'WA A Jakarta','Asia/Jakarta'),($2,'WA B Makassar','Asia/Makassar'),($3,'WA C Baru','Asia/Jakarta')`, outA, outB, outC)

	rd := read.New(pool)
	oct := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	reset := func() {
		exec(`DELETE FROM orders`) // order_items, order_refunds and their items cascade
		exec(`DELETE FROM shifts`)
		exec(`DELETE FROM outlet_bottle_targets`)
	}

	type line struct {
		size   string
		qty    int
		sub    string // subtotal; "" = 10000 per unit
		reward bool   // free-reward flag: reward_promotion_id set
		bundle int    // bundle_group, 0 = none
	}
	seq := 0
	// A 'refunded' order is inserted completed and flipped by refund(): flipping it first would make the
	// 0077 catch-up trigger add its own legacy_full refund row.
	toRefunded := map[string]bool{}
	// sale inserts one order on a business day (local midday) with its lines and returns the order id
	// and the line ids. The order business_date comes from the 0059 trigger.
	sale := func(outlet, day, status string, lines ...line) (string, []string) {
		t.Helper()
		seq++
		oid := fmt.Sprintf("00000000-0000-4000-8f31-%012d", seq)
		if status == "refunded" {
			toRefunded[oid] = true
			status = "completed"
		}
		exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at)
		      VALUES($1,$1,$2,$2,$3,$4,'WA',0,0,'cash',$5,($6||'T05:00:00Z')::timestamptz)`, oid, fmt.Sprintf("WA-%d", seq), outlet, cashier, status, day)
		ids := make([]string, len(lines))
		for i, l := range lines {
			ids[i] = fmt.Sprintf("00000000-0000-4000-8f32-%012d", seq*100+i)
			sub := l.sub
			if sub == "" {
				sub = fmt.Sprint(10000 * l.qty)
			}
			var reward, group, role any
			if l.reward {
				reward = "00000000-0000-4000-8f33-000000000001"
			}
			if l.bundle > 0 {
				group, role = l.bundle, []string{"large", "atomizer", "vial"}[i%3]
			}
			exec(`INSERT INTO order_items(id,order_id,product_id,product_name,variant_size,price,quantity,subtotal,line_no,net_amount,reward_promotion_id,bundle_group,bundle_role)
			      VALUES($1,$2,$3,'WA Parfum',$4,10000,$5,$6::numeric,$7,$6::numeric,$8,$9,$10)`,
				ids[i], oid, "00000000-0000-4000-8f34-000000000001", l.size, l.qty, sub, i+1, reward, group, role)
		}
		return oid, ids
	}
	// refund records one refund of the given lines/quantities on a refund business day, filed at
	// refundOutlet (the returning outlet on a cross-outlet return).
	refundSeq := 0
	refund := func(oid, refundOutlet, day string, itemIDs []string, qty []int) {
		t.Helper()
		refundSeq++
		rid := fmt.Sprintf("00000000-0000-4000-8f35-%012d", refundSeq)
		exec(`INSERT INTO order_refunds(id,order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key,refunded_at,refund_business_date)
		      VALUES($1,$2,$3,1,'partial',1,1,'cash','wa',$4,($5||'T05:00:00Z')::timestamptz,$5::date)`,
			rid, oid, refundOutlet, fmt.Sprintf("wa-key-%d", refundSeq), day)
		for i, id := range itemIDs {
			exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,$3,1,false)`, rid, id, qty[i])
		}
		if toRefunded[oid] {
			exec(`UPDATE orders SET status='refunded' WHERE id=$1`, oid)
		}
	}
	report := func(all bool, outlets []string, month time.Time) api.WeeklyAchievementReport {
		t.Helper()
		v, err := rd.WeeklyAchievement(ctx, all, outlets, month)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	outletOf := func(v api.WeeklyAchievementReport, id string) api.WeeklyAchievementOutlet {
		t.Helper()
		for _, o := range v.Outlets {
			if o.OutletId == id {
				return o
			}
		}
		t.Fatalf("outlet %s not in %+v", id, v.Outlets)
		return api.WeeklyAchievementOutlet{}
	}
	bottlesOf := func(id string, month time.Time) map[string]int {
		t.Helper()
		return outletOf(report(true, nil, month), id).Bottles
	}
	wantBottles := func(name string, got, want map[string]int) {
		t.Helper()
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("%s: bottles=%v want %v", name, got, want)
		}
	}
	const (
		ext120  = "120ml EXTRAIT DE PARFUM"
		ext110  = "110ml EXTRAIT DE PARFUM"
		gift    = "15ml GIFT SET BOX"
		atom    = "10ml ATOMIZER"
		vial    = "2ml PARFUM INTENSE"
		unknown = "75ml NEW"
	)

	t.Run("sums_bottle_sizes_only", func(t *testing.T) {
		reset()
		sale(outA, "2026-10-01", "completed", line{size: ext120, qty: 2}, line{size: gift, qty: 1}, line{size: atom, qty: 3}, line{size: vial, qty: 1})
		wantBottles("sums", bottlesOf(outA, oct), map[string]int{"2026-10-01": 3})
	})

	t.Run("bundle_counts_one", func(t *testing.T) {
		reset()
		sale(outA, "2026-10-02", "completed", line{size: ext110, qty: 1, bundle: 1}, line{size: atom, qty: 1, bundle: 1}, line{size: vial, qty: 1, bundle: 1})
		wantBottles("bundle", bottlesOf(outA, oct), map[string]int{"2026-10-02": 1})
	})

	t.Run("free_reward_skipped_discounted_reward_counts", func(t *testing.T) {
		reset()
		sale(outA, "2026-10-03", "completed",
			line{size: ext120, qty: 1, sub: "0", reward: true},     // free prize: skipped
			line{size: ext120, qty: 1, sub: "50000", reward: true}, // discounted reward: counts
			line{size: ext120, qty: 1, sub: "0"})                   // Rp0 price, no reward promotion: counts
		wantBottles("reward", bottlesOf(outA, oct), map[string]int{"2026-10-03": 2})
	})

	t.Run("refund_lands_on_refund_day", func(t *testing.T) {
		reset()
		// Full refund in a later week: the sale stays on its day, the refund comes off the refund day.
		full, fullItems := sale(outA, "2026-10-05", "refunded", line{size: ext120, qty: 2})
		refund(full, outA, "2026-10-14", fullItems, []int{2})
		// Partial refund of 1 of 3.
		part, partItems := sale(outA, "2026-10-06", "partially_refunded", line{size: ext110, qty: 3})
		refund(part, outA, "2026-10-07", partItems, []int{1})
		// A free reward line returned with its paid sibling: only the paid bottle comes off.
		mix, mixItems := sale(outA, "2026-10-08", "refunded", line{size: ext120, qty: 1}, line{size: ext120, qty: 1, sub: "0", reward: true})
		refund(mix, outA, "2026-10-20", mixItems, []int{1, 1})
		// A September sale refunded in October: October loses the bottle, September is outside the month.
		sep, sepItems := sale(outA, "2026-09-28", "refunded", line{size: ext110, qty: 1})
		refund(sep, outA, "2026-10-03", sepItems, []int{1})
		wantBottles("refunds", bottlesOf(outA, oct), map[string]int{
			"2026-10-05": 2, "2026-10-06": 3, "2026-10-07": -1, "2026-10-08": 1,
			"2026-10-14": -2, "2026-10-20": -1, "2026-10-03": -1,
		})
	})

	t.Run("legacy_full_refund_counts_on_its_day", func(t *testing.T) {
		reset()
		// Flipping a completed order to refunded with no refund row: the 0077 trigger writes a legacy_full
		// row with every line, dated by the order's refund_business_date.
		oid, _ := sale(outA, "2026-10-05", "completed", line{size: ext120, qty: 2}, line{size: atom, qty: 1})
		exec(`UPDATE orders SET status='refunded', refunded_at='2026-10-09T05:00:00Z', refund_business_date='2026-10-09' WHERE id=$1`, oid)
		var scope string
		if err := pool.QueryRow(ctx, `SELECT scope FROM order_refunds WHERE order_id=$1`, oid).Scan(&scope); err != nil || scope != "legacy_full" {
			t.Fatalf("trigger refund scope=%q err=%v", scope, err)
		}
		wantBottles("legacy_full", bottlesOf(outA, oct), map[string]int{"2026-10-05": 2, "2026-10-09": -2})
	})

	t.Run("cross_outlet_return_charges_selling_outlet", func(t *testing.T) {
		reset()
		oid, items := sale(outA, "2026-10-10", "partially_refunded", line{size: ext120, qty: 2})
		refund(oid, outB, "2026-10-12", items, []int{1}) // returned at B
		v := report(true, nil, oct)
		wantBottles("A", outletOf(v, outA).Bottles, map[string]int{"2026-10-10": 2, "2026-10-12": -1})
		wantBottles("B", outletOf(v, outB).Bottles, map[string]int{})
	})

	t.Run("void_ignored", func(t *testing.T) {
		reset()
		oid, items := sale(outC, "2026-10-04", "cancelled", line{size: ext120, qty: 2})
		refund(oid, outC, "2026-10-06", items, []int{1}) // a refund on a voided sale never counts either
		o := outletOf(report(true, nil, oct), outC)
		wantBottles("void", o.Bottles, map[string]int{})
		if o.StartDate != nil {
			t.Fatalf("a cancelled sale set startDate=%s", *o.StartDate)
		}
	})

	t.Run("start_date_is_first_sale_ever", func(t *testing.T) {
		reset()
		sale(outA, "2026-09-15", "completed", line{size: ext120, qty: 1})
		sale(outA, "2026-10-10", "completed", line{size: ext120, qty: 1})
		sale(outB, "2026-10-20", "completed", line{size: ext120, qty: 1})
		sale(outB, "2026-08-01", "cancelled", line{size: ext120, qty: 1}) // earlier but void
		// An outlet that never sold whose uuid sorts before the ones that did: it must not inherit a start date.
		const outZ = "00000000-0000-4000-8f30-000000000000"
		exec(`INSERT INTO outlets(id,name) VALUES($1,'WA Z Nol')`, outZ)
		t.Cleanup(func() { exec(`DELETE FROM outlets WHERE id=$1`, outZ) })
		v := report(true, nil, oct)
		str := func(p *string) string {
			if p == nil {
				return "<nil>"
			}
			return *p
		}
		if g := str(outletOf(v, outA).StartDate); g != "2026-09-15" {
			t.Fatalf("A startDate=%s", g)
		}
		if g := str(outletOf(v, outB).StartDate); g != "2026-10-20" {
			t.Fatalf("B startDate=%s", g)
		}
		if g := str(outletOf(v, outC).StartDate); g != "<nil>" {
			t.Fatalf("C startDate=%s", g)
		}
		if g := str(outletOf(v, outZ).StartDate); g != "<nil>" {
			t.Fatalf("Z (never sold, uuid sorts first) startDate=%s", g)
		}
	})

	t.Run("today_closed", func(t *testing.T) {
		reset()
		todayOf := func(outlet string) string {
			var s string
			if err := pool.QueryRow(ctx, `SELECT business_date_at($1, now())::text`, outlet).Scan(&s); err != nil {
				t.Fatal(err)
			}
			return s
		}
		shift := func(outlet, status string) {
			closed := "NULL"
			if status == "closed" {
				closed = "now()"
			}
			exec(fmt.Sprintf(`INSERT INTO shifts(outlet_id,cashier_id,cashier_name,status,opened_at,closed_at,business_date)
			      VALUES($1,$2,'WA',$3,now()-interval '1 hour',%s,business_date_at($1, now()))`, closed), outlet, cashier, status)
		}
		check := func(name string, want bool) {
			t.Helper()
			o := outletOf(report(true, nil, oct), outA)
			if o.TodayClosed != want {
				t.Fatalf("%s: todayClosed=%v want %v", name, o.TodayClosed, want)
			}
			if o.Today != todayOf(outA) {
				t.Fatalf("%s: today=%s want %s", name, o.Today, todayOf(outA))
			}
		}
		check("no shift", false)
		shift(outA, "open")
		check("open shift", false)
		exec(`DELETE FROM shifts`)
		shift(outA, "closed")
		check("closed shift", true)
		shift(outA, "open")
		check("closed plus a second open", false)
		// Each outlet answers with its own zone: Jakarta and Jayapura are two hours apart. The zone rule is
		// pinned at a fixed instant; the report's today (read at its own instant) must equal the SQL value
		// taken just before or just after the call, so midnight cannot make this flaky.
		const outJ = "00000000-0000-4000-8f30-000000000006"
		exec(`INSERT INTO outlets(id,name,timezone) VALUES($1,'WA J Jayapura','Asia/Jayapura')`, outJ)
		t.Cleanup(func() { exec(`DELETE FROM outlets WHERE id=$1`, outJ) })
		var jkt, jyp string
		if err := pool.QueryRow(ctx, `SELECT business_date_at($1,'2026-10-01T16:00:00Z')::text, business_date_at($2,'2026-10-01T16:00:00Z')::text`, outA, outJ).Scan(&jkt, &jyp); err != nil {
			t.Fatal(err)
		}
		if jkt != "2026-10-01" || jyp != "2026-10-02" {
			t.Fatalf("zone rule at a fixed instant: jakarta=%s jayapura=%s", jkt, jyp)
		}
		for _, id := range []string{outA, outJ} {
			before := todayOf(id)
			got := outletOf(report(true, nil, oct), id).Today
			if after := todayOf(id); got != before && got != after {
				t.Fatalf("outlet %s today=%s, want %s or %s", id, got, before, after)
			}
		}
	})

	t.Run("unclassified_size_listed_not_counted", func(t *testing.T) {
		reset()
		sale(outA, "2026-10-09", "completed", line{size: unknown, qty: 2}, line{size: ext120, qty: 1})
		// Catalogue sizes: an active variant of a sellable product is listed, an inactive variant and a
		// variant of a non-sellable or an inactive product are not.
		exec(`INSERT INTO products(id,name,sellable) VALUES
		  ('00000000-0000-4000-8f36-000000000001','WA Sellable',true),('00000000-0000-4000-8f36-000000000002','WA Not for sale',false)`)
		exec(`INSERT INTO products(id,name,sellable,is_active) VALUES('00000000-0000-4000-8f36-000000000003','WA Inactive product',true,false)`)
		exec(`INSERT INTO product_variants(product_id,size,price,is_active,sku) VALUES
		  ('00000000-0000-4000-8f36-000000000001','90ml CATALOGUE ONLY',1,true,'WA-S1'),
		  ('00000000-0000-4000-8f36-000000000001','50ml INACTIVE',1,false,'WA-S2'),
		  ('00000000-0000-4000-8f36-000000000002','60ml NOT SELLABLE',1,true,'WA-S3'),
		  ('00000000-0000-4000-8f36-000000000003','70ml INACTIVE PRODUCT',1,true,'WA-S5'),
		  ('00000000-0000-4000-8f36-000000000001','120ml EXTRAIT DE PARFUM',1,true,'WA-S4')`)
		t.Cleanup(func() {
			exec(`DELETE FROM products WHERE id IN ('00000000-0000-4000-8f36-000000000001','00000000-0000-4000-8f36-000000000002','00000000-0000-4000-8f36-000000000003')`)
		})
		v := report(true, nil, oct)
		if want := []string{"75ml NEW", "90ml CATALOGUE ONLY"}; !reflect.DeepEqual(v.UnclassifiedSizes, want) {
			t.Fatalf("unclassified=%v want %v", v.UnclassifiedSizes, want)
		}
		wantBottles("unclassified not counted", outletOf(v, outA).Bottles, map[string]int{"2026-10-09": 1})
		// A scope without the sale still lists the catalogue size, not the sale-line one.
		vc := report(false, []string{outC}, oct)
		if want := []string{"90ml CATALOGUE ONLY"}; !reflect.DeepEqual(vc.UnclassifiedSizes, want) {
			t.Fatalf("scoped unclassified=%v want %v", vc.UnclassifiedSizes, want)
		}
		// Once classified, it is no longer listed.
		exec(`INSERT INTO bottle_sizes(size,counts_as_bottle) VALUES('75ml NEW',true),('90ml CATALOGUE ONLY',false)`)
		t.Cleanup(func() { exec(`DELETE FROM bottle_sizes WHERE size IN ('75ml NEW','90ml CATALOGUE ONLY')`) })
		if v2 := report(true, nil, oct); len(v2.UnclassifiedSizes) != 0 {
			t.Fatalf("classified sizes still listed: %v", v2.UnclassifiedSizes)
		}
		wantBottles("classified counts", outletOf(report(true, nil, oct), outA).Bottles, map[string]int{"2026-10-09": 3})
	})

	t.Run("target_returned", func(t *testing.T) {
		reset()
		exec(`INSERT INTO outlet_bottle_targets(outlet_id,month,mon_thu,friday,saturday,sunday,overrides)
		      VALUES($1,'2026-10-01',12,15,20,18,'{"2026-10-17": 30}')`, outA)
		o := outletOf(report(true, nil, oct), outA)
		want := &api.BottleTarget{MonThu: 12, Friday: 15, Saturday: 20, Sunday: 18, Overrides: map[string]int{"2026-10-17": 30}}
		if !reflect.DeepEqual(o.Target, want) {
			t.Fatalf("target=%+v want %+v", o.Target, want)
		}
		if outletOf(report(true, nil, oct), outB).Target != nil {
			t.Fatal("B has no target row but got one")
		}
		if outletOf(report(true, nil, time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)), outA).Target != nil {
			t.Fatal("November has no target row but got one")
		}
	})

	t.Run("inactive_outlet_listed_only_with_bottles", func(t *testing.T) {
		reset()
		const outD = "00000000-0000-4000-8f30-000000000004"
		const outE = "00000000-0000-4000-8f30-000000000005"
		exec(`INSERT INTO outlets(id,name,is_active) VALUES($1,'WA D Tutup',false),($2,'WA E Tutup',false)`, outD, outE)
		t.Cleanup(func() {
			exec(`DELETE FROM orders`)
			exec(`DELETE FROM outlets WHERE id IN ($1,$2)`, outD, outE)
		})
		sale(outD, "2026-10-11", "completed", line{size: ext120, qty: 1})
		v := report(true, nil, oct)
		ids := make([]string, len(v.Outlets))
		for i, o := range v.Outlets {
			ids[i] = o.OutletId
		}
		if want := []string{outA, outB, outC, outD}; !reflect.DeepEqual(ids, want) {
			t.Fatalf("outlets=%v want %v (name order, E has no bottles)", ids, want)
		}
	})

	t.Run("scope_and_roles", func(t *testing.T) {
		reset()
		secret := []byte("WA-SYNTHETIC-TEST-KEY")
		h := &Handlers{Repo: rd}
		router := chi.NewRouter()
		router.With(mw.RequireAuth(&config.Config{AccessSecret: secret}), mw.RequirePermission("view_reports")).
			Get("/reports/weekly-achievement", h.WeeklyAchievement)
		get := func(path, role, outlet string, cov coverage.Coverage, header string) (int, []byte) {
			t.Helper()
			tok, err := auth.IssueAccessCov(secret, time.Hour, cashier, role, outlet, []string{"view_reports"}, 0, cov)
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.Header.Set("Authorization", "Bearer "+tok)
			if header != "" {
				req.Header.Set("X-Outlet-Id", header)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			return w.Code, w.Body.Bytes()
		}
		const path = "/reports/weekly-achievement?month=2026-10"
		outletIDs := func(code int, body []byte) []string {
			t.Helper()
			if code != 200 {
				t.Fatalf("%d %s", code, body)
			}
			var r struct{ Data api.WeeklyAchievementReport }
			if err := json.Unmarshal(body, &r); err != nil {
				t.Fatal(err)
			}
			if r.Data.Month != "2026-10" {
				t.Fatalf("month=%s", r.Data.Month)
			}
			ids := []string{}
			for _, o := range r.Data.Outlets {
				ids = append(ids, o.OutletId)
			}
			return ids
		}
		expect := func(name string, got, want []string) {
			t.Helper()
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("%s: outlets=%v want %v", name, got, want)
			}
		}
		none := coverage.Coverage{}
		expect("admin, no outlet", outletIDs(get(path, "admin", "", none, "")), []string{outA, outB, outC})
		expect("admin, header A", outletIDs(get(path, "admin", "", none, outA)), []string{outA})
		expect("manager of A and B, header A", outletIDs(get(path, "manager", outA, coverage.Coverage{OutletIDs: []string{outA, outB}}, outA)), []string{outA, outB})
		expect("manager of A and B, no header", outletIDs(get(path, "manager", outA, coverage.Coverage{OutletIDs: []string{outA, outB}}, "")), []string{outA, outB})
		expect("manager of every outlet", outletIDs(get(path, "manager", "", coverage.Coverage{All: true}, "")), []string{outA, outB, outC})
		expect("manager of every outlet, header B", outletIDs(get(path, "manager", "", coverage.Coverage{All: true}, outB)), []string{outB})
		expect("manager covering nothing", outletIDs(get(path, "manager", "", coverage.Coverage{OutletIDs: []string{}}, "")), []string{})

		// A cashier holding view_reports is refused, even before the month is read.
		for _, p := range []string{path, "/reports/weekly-achievement?month=nope"} {
			if code, body := get(p, "cashier", outA, none, ""); code != 403 {
				t.Fatalf("cashier %s: %d %s", p, code, body)
			}
		}
		for name, p := range map[string]string{
			"month 13":     "/reports/weekly-achievement?month=2026-13",
			"short month":  "/reports/weekly-achievement?month=2026-1",
			"no month":     "/reports/weekly-achievement",
			"year 2019":    "/reports/weekly-achievement?month=2019-12",
			"year 2101":    "/reports/weekly-achievement?month=2101-01",
			"full date":    "/reports/weekly-achievement?month=2026-10-01",
			"trailing":     "/reports/weekly-achievement?month=2026-10x",
			"bad outletId": "/reports/weekly-achievement?month=2026-10&outletId=nope",
		} {
			if code, body := get(p, "admin", "", none, ""); code != 400 {
				t.Fatalf("%s: %d %s", name, code, body)
			}
		}
	})

	t.Run("bottle_targets", func(t *testing.T) { runBottleTargets(t, pool, outA, outB, outC, cashier) })
}
