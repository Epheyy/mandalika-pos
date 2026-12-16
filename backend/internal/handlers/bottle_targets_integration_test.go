package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// runBottleTargets is the target and bottle-size read/save gate (called from
// TestWeeklyAchievementPostgres, outlets A, B, C already inserted). Every subtest clears targets and
// orders first.
func runBottleTargets(t *testing.T, pool *pgxpool.Pool, outA, outB, outC, userID string) {
	ctx := context.Background()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id)
	      VALUES($1,'wa-admin@example.invalid','x','WA Admin','admin',NULL)`, userID)
	secret := []byte("WA-TARGETS-SYNTHETIC-KEY")
	h := &Handlers{Repo: read.New(pool), Write: write.New(pool)}
	router := chi.NewRouter()
	router.Group(func(r chi.Router) {
		r.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}), mw.RequirePermission("view_reports"), mw.RequireCatalogueWide())
		r.Get("/bottle-targets", h.GetBottleTargets)
		r.Put("/bottle-targets", h.SaveBottleTargets)
		r.Get("/bottle-sizes", h.ListBottleSizes)
		r.Put("/bottle-sizes", h.SetBottleSize)
	})
	call := func(method, path, body, role string, cov coverage.Coverage) (int, []byte) {
		t.Helper()
		tok, err := auth.IssueAccessCov(secret, time.Hour, userID, role, "", []string{"view_reports"}, 0, cov)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader([]byte(body)))
		req.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w.Code, w.Body.Bytes()
	}
	admin := func(method, path, body string) (int, []byte) {
		return call(method, path, body, "admin", coverage.Coverage{})
	}
	reset := func() {
		exec(`DELETE FROM orders`)
		exec(`DELETE FROM outlet_bottle_targets`)
	}
	month := func(code int, body []byte) map[string]api.BottleTargetRow {
		t.Helper()
		if code != 200 {
			t.Fatalf("%d %s", code, body)
		}
		var r struct{ Data api.BottleTargetMonth }
		if err := json.Unmarshal(body, &r); err != nil {
			t.Fatal(err)
		}
		if r.Data.Month != "2026-10" {
			t.Fatalf("month=%s", r.Data.Month)
		}
		names := []string{}
		rows := map[string]api.BottleTargetRow{}
		for _, o := range r.Data.Outlets {
			names = append(names, o.OutletName)
			rows[o.OutletId] = o
		}
		if want := []string{"WA A Jakarta", "WA B Makassar", "WA C Baru"}; !reflect.DeepEqual(names, want) {
			t.Fatalf("outlets=%v want %v", names, want)
		}
		return rows
	}
	getMonth := func() map[string]api.BottleTargetRow {
		t.Helper()
		return month(admin("GET", "/bottle-targets?month=2026-10", ""))
	}
	item := func(outlet string, version int, target string) string {
		if target == "" {
			return fmt.Sprintf(`{"outletId":%q,"version":%d}`, outlet, version)
		}
		return fmt.Sprintf(`{"outletId":%q,"version":%d,"target":%s}`, outlet, version, target)
	}
	save := func(items ...string) (int, []byte) {
		return admin("PUT", "/bottle-targets", `{"month":"2026-10","items":[`+strings.Join(items, ",")+`]}`)
	}
	const t12 = `{"monThu":12,"friday":15,"saturday":20,"sunday":18,"overrides":{"2026-10-06":0}}`
	want12 := &api.BottleTarget{MonThu: 12, Friday: 15, Saturday: 20, Sunday: 18, Overrides: map[string]int{"2026-10-06": 0}}
	quickSale := func(n int, outlet, day, size string, qty int) {
		t.Helper()
		oid := fmt.Sprintf("00000000-0000-4000-8f41-%012d", n)
		exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at)
		      VALUES($1,$1,$2,$2,$3,$4,'WA',0,0,'cash','completed',($5||'T05:00:00Z')::timestamptz)`, oid, fmt.Sprintf("WT-%d", n), outlet, userID, day)
		exec(`INSERT INTO order_items(order_id,product_id,product_name,variant_size,price,quantity,subtotal,line_no,net_amount)
		      VALUES($1,'00000000-0000-4000-8f34-000000000001','WA Parfum',$2,10000,$3,10000,1,10000)`, oid, size, qty)
	}

	t.Run("save_and_read_back", func(t *testing.T) {
		reset()
		quickSale(1, outB, "2026-10-02", "120ml EXTRAIT DE PARFUM", 1)
		before := getMonth()
		if r := before[outA]; r.Version != 0 || r.Target != nil || r.OnPos || r.UpdatedAt != nil || r.UpdatedByName != nil {
			t.Fatalf("A before: %+v", r)
		}
		code, body := save(item(outA, 0, t12))
		rows := month(code, body) // the save answers with the whole month, read after commit
		a := rows[outA]
		if a.Version != 1 || !reflect.DeepEqual(a.Target, want12) || a.UpdatedAt == nil || a.UpdatedByName == nil || *a.UpdatedByName != "WA Admin" {
			t.Fatalf("A after: %+v", a)
		}
		if rows[outB].Version != 0 || rows[outB].Target != nil {
			t.Fatalf("B touched: %+v", rows[outB])
		}
		if !rows[outB].OnPos || rows[outA].OnPos || rows[outC].OnPos {
			t.Fatalf("onPos A=%v B=%v C=%v", rows[outA].OnPos, rows[outB].OnPos, rows[outC].OnPos)
		}
		if !reflect.DeepEqual(getMonth()[outA], a) {
			t.Fatal("GET differs from the save response")
		}
		var cv int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM content_versions`).Scan(&cv); err != nil || cv != 0 {
			t.Fatalf("a target save touched content_versions: %d %v", cv, err)
		}
	})

	// allRows reads a month and returns every listed outlet by id (no name check).
	allRows := func(mon string) map[string]api.BottleTargetRow {
		t.Helper()
		code, body := admin("GET", "/bottle-targets?month="+mon, "")
		if code != 200 {
			t.Fatalf("%d %s", code, body)
		}
		var r struct{ Data api.BottleTargetMonth }
		if err := json.Unmarshal(body, &r); err != nil {
			t.Fatal(err)
		}
		rows := map[string]api.BottleTargetRow{}
		for _, o := range r.Data.Outlets {
			rows[o.OutletId] = o
		}
		return rows
	}

	t.Run("inactive_outlets_listed_with_sales_or_target", func(t *testing.T) {
		reset()
		const (
			outD = "00000000-0000-4000-8f30-0000000000d4" // inactive, sale in the month
			outE = "00000000-0000-4000-8f30-0000000000d5" // inactive, stored target only
			outF = "00000000-0000-4000-8f30-0000000000d6" // inactive, sale in another month only
		)
		exec(`INSERT INTO outlets(id,name,is_active) VALUES($1,'WA D Tutup',false),($2,'WA E Tutup',false),($3,'WA F Tutup',false)`, outD, outE, outF)
		t.Cleanup(func() {
			reset()
			exec(`DELETE FROM outlets WHERE id IN ($1,$2,$3)`, outD, outE, outF)
		})
		quickSale(10, outD, "2026-10-12", "120ml EXTRAIT DE PARFUM", 1)
		quickSale(11, outF, "2026-09-12", "120ml EXTRAIT DE PARFUM", 1)
		exec(`INSERT INTO outlet_bottle_targets(outlet_id,month,mon_thu,friday,saturday,sunday,overrides)
		      VALUES($1,'2026-10-01',1,2,3,4,'{}')`, outE)
		rows := allRows("2026-10")
		if d, ok := rows[outD]; !ok || d.Inactive == nil || !*d.Inactive || !d.OnPos {
			t.Fatalf("D (sale in month): %+v ok=%v", d, ok)
		}
		if e, ok := rows[outE]; !ok || e.Inactive == nil || !*e.Inactive || e.Target == nil || e.Version != 1 {
			t.Fatalf("E (stored row): %+v ok=%v", e, ok)
		}
		if _, ok := rows[outF]; ok {
			t.Fatal("F has neither a sale nor a target in the month but is listed")
		}
		if rows[outA].Inactive != nil {
			t.Fatalf("an active outlet must not carry inactive: %+v", rows[outA])
		}
		// A target can be saved for a listed inactive outlet.
		if code, body := save(item(outD, 0, t12)); code != 200 {
			t.Fatalf("save for inactive D: %d %s", code, body)
		}
		if got := allRows("2026-10")[outD]; got.Version != 1 || !reflect.DeepEqual(got.Target, want12) {
			t.Fatalf("D after save: %+v", got)
		}
	})

	t.Run("inactive_outlet_with_only_a_refund_is_listed", func(t *testing.T) {
		reset()
		const (
			outG = "00000000-0000-4000-8f30-0000000000d7" // inactive, September sale refunded in October
			outH = "00000000-0000-4000-8f30-0000000000d8" // inactive, the returning outlet of that refund
		)
		exec(`INSERT INTO outlets(id,name,is_active) VALUES($1,'WA G Tutup',false),($2,'WA H Tutup',false)`, outG, outH)
		t.Cleanup(func() {
			reset()
			exec(`DELETE FROM outlets WHERE id IN ($1,$2)`, outG, outH)
		})
		quickSale(13, outG, "2026-09-20", "120ml EXTRAIT DE PARFUM", 1)
		var oid, itemID string
		if err := pool.QueryRow(ctx, `SELECT o.id::text, i.id::text FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.outlet_id=$1`, outG).Scan(&oid, &itemID); err != nil {
			t.Fatal(err)
		}
		const rid = "00000000-0000-4000-8f43-000000000001"
		// The refund is filed at H (the returning outlet) but belongs to G's sale.
		exec(`INSERT INTO order_refunds(id,order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key,refunded_at,refund_business_date)
		      VALUES($1,$2,$3,1,'partial',1,1,'cash','wa','wa-bt-key-1','2026-10-06T05:00:00Z','2026-10-06')`, rid, oid, outH)
		exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,1,1,false)`, rid, itemID)
		rows := allRows("2026-10")
		if g, ok := rows[outG]; !ok || g.Inactive == nil || !*g.Inactive {
			t.Fatalf("G (refund in the month) not listed: %+v ok=%v", g, ok)
		}
		if _, ok := rows[outH]; ok {
			t.Fatal("H only filed the refund; the selling outlet carries it, so H must not be listed")
		}
		if _, ok := allRows("2026-09")[outG]; !ok {
			t.Fatal("G has a sale in September and must be listed there")
		}
		if _, ok := allRows("2026-11")[outG]; ok {
			t.Fatal("G has nothing in November but is listed")
		}
	})

	t.Run("on_pos_means_first_sale_by_end_of_month", func(t *testing.T) {
		reset()
		quickSale(12, outB, "2026-12-03", "120ml EXTRAIT DE PARFUM", 1)
		if allRows("2026-11")[outB].OnPos {
			t.Fatal("first sale in December: November must be belum di POS")
		}
		if !allRows("2026-12")[outB].OnPos {
			t.Fatal("first sale in December: December must be on POS")
		}
		if !allRows("2027-01")[outB].OnPos {
			t.Fatal("an earlier first sale stays on POS in later months")
		}
	})

	t.Run("save_again_bumps_version", func(t *testing.T) {
		reset()
		save(item(outA, 0, t12))
		code, body := save(item(outA, 1, `{"monThu":1,"friday":2,"saturday":3,"sunday":4,"overrides":{}}`))
		a := month(code, body)[outA]
		if a.Version != 2 || a.Target == nil || a.Target.MonThu != 1 || a.Target.Sunday != 4 || len(a.Target.Overrides) != 0 {
			t.Fatalf("A: %+v", a)
		}
	})

	t.Run("stale_version_refuses_whole_save", func(t *testing.T) {
		reset()
		save(item(outA, 0, t12))
		code, body := save(item(outA, 1, `{"monThu":99,"friday":99,"saturday":99,"sunday":99,"overrides":{}}`),
			item(outB, 5, `{"monThu":7,"friday":7,"saturday":7,"sunday":7,"overrides":{}}`))
		if code != 409 || !strings.Contains(string(body), "Target sudah diubah orang lain. Muat ulang lalu ulangi.") {
			t.Fatalf("%d %s", code, body)
		}
		rows := getMonth()
		if rows[outA].Version != 1 || !reflect.DeepEqual(rows[outA].Target, want12) || rows[outB].Version != 0 {
			t.Fatalf("a refused save stored something: A=%+v B=%+v", rows[outA], rows[outB])
		}
	})

	t.Run("concurrent_first_save_one_wins", func(t *testing.T) {
		reset()
		const n = 8
		codes := make([]int, n)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				codes[i], _ = save(item(outC, 0, fmt.Sprintf(`{"monThu":%d,"friday":1,"saturday":1,"sunday":1,"overrides":{}}`, i+1)))
			}()
		}
		close(start)
		wg.Wait()
		ok, conflict := 0, 0
		for _, c := range codes {
			switch c {
			case 200:
				ok++
			case 409:
				conflict++
			}
		}
		if ok != 1 || conflict != n-1 {
			t.Fatalf("codes=%v want one 200 and %d 409", codes, n-1)
		}
		if v := getMonth()[outC].Version; v != 1 {
			t.Fatalf("version=%d", v)
		}
	})

	t.Run("clear_removes_row", func(t *testing.T) {
		reset()
		save(item(outA, 0, t12))
		rows := month(save(item(outA, 1, "")))
		if rows[outA].Version != 0 || rows[outA].Target != nil || rows[outA].UpdatedAt != nil {
			t.Fatalf("A after clear: %+v", rows[outA])
		}
		// Clearing a row that is already gone with version 0 is a no-op success.
		if code, body := save(item(outA, 0, "")); code != 200 {
			t.Fatalf("second clear: %d %s", code, body)
		}
		// A stale clear is refused.
		save(item(outA, 0, t12))
		if code, _ := save(item(outA, 7, "")); code != 409 {
			t.Fatalf("stale clear: %d", code)
		}
		// The version restarts at 1 after a clear and a new save.
		save(item(outA, 1, ""))
		if v := month(save(item(outA, 0, t12)))[outA].Version; v != 1 {
			t.Fatalf("version after clear+save=%d", v)
		}
	})

	t.Run("refuses_bad_numbers_and_dates", func(t *testing.T) {
		reset()
		const num = "Target WA A Jakarta harus bilangan bulat 0 sampai 100.000."
		const day = "Tanggal pengecualian WA A Jakarta harus di dalam bulan ini."
		many := make([]string, 0, 32)
		for d := 1; d <= 31; d++ {
			many = append(many, fmt.Sprintf(`"2026-10-%02d":1`, d))
		}
		many = append(many, `"2026-11-01":1`)
		for name, c := range map[string]struct{ target, msg string }{
			"negative day":        {`{"monThu":-1,"friday":1,"saturday":1,"sunday":1,"overrides":{}}`, num},
			"over 100000":         {`{"monThu":1,"friday":1,"saturday":100001,"sunday":1,"overrides":{}}`, num},
			"fractional":          {`{"monThu":12.5,"friday":1,"saturday":1,"sunday":1,"overrides":{}}`, num},
			"missing day":         {`{"monThu":1,"saturday":1,"sunday":1,"overrides":{}}`, num},
			"override next month": {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"2026-11-01":3}}`, day},
			"override negative":   {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"2026-10-05":-1}}`, num},
			"override null":       {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"2026-10-06":null}}`, num},
			"day null":            {`{"monThu":null,"friday":1,"saturday":1,"sunday":1,"overrides":{}}`, num},
			"override fractional": {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"2026-10-05":1.5}}`, num},
			"override not a date": {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"2026-10-32":3}}`, day},
			"override junk key":   {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{"nope":3}}`, day},
			"32 overrides":        {`{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{` + strings.Join(many, ",") + `}}`, day},
		} {
			code, body := save(item(outA, 0, c.target))
			var e struct{ Error string }
			if code != 422 || json.Unmarshal(body, &e) != nil || e.Error != c.msg {
				t.Fatalf("%s: %d %s", name, code, body)
			}
		}
		if getMonth()[outA].Version != 0 {
			t.Fatal("a refused save stored a row")
		}
		// 400s and 404.
		good := `{"monThu":1,"friday":1,"saturday":1,"sunday":1,"overrides":{}}`
		over := make([]string, 201)
		for i := range over {
			over[i] = item(outA, 0, good)
		}
		const ghost = "00000000-0000-4000-8f30-0000000000ff"
		for name, c := range map[string]struct {
			body string
			code int
		}{
			"no items":       {`{"month":"2026-10","items":[]}`, 400},
			"201 items":      {`{"month":"2026-10","items":[` + strings.Join(over, ",") + `]}`, 400},
			"duplicate":      {`{"month":"2026-10","items":[` + item(outA, 0, good) + "," + item(outA, 0, good) + `]}`, 400},
			"bad month":      {`{"month":"2026-13","items":[` + item(outA, 0, good) + `]}`, 400},
			"bad outlet id":  {`{"month":"2026-10","items":[` + item(outA, 0, good) + `,{"outletId":"nope","version":0}]}`, 400},
			"negative ver":   {`{"month":"2026-10","items":[` + item(outA, -1, good) + `]}`, 400},
			"unknown outlet": {`{"month":"2026-10","items":[` + item(ghost, 0, good) + `]}`, 404},
		} {
			if code, body := admin("PUT", "/bottle-targets", c.body); code != c.code {
				t.Fatalf("%s: %d %s", name, code, body)
			}
		}
		if code, _ := admin("GET", "/bottle-targets?month=2026-1", ""); code != 400 {
			t.Fatalf("bad GET month: %d", code)
		}
	})

	t.Run("sizes_list_and_set", func(t *testing.T) {
		reset()
		const pid = "00000000-0000-4000-8f42-000000000001"
		exec(`INSERT INTO products(id,name) VALUES($1,'WA Size Product')`, pid)
		exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,'33ml UNSEEN',1,'WA-U1'),($1,'33ml UNSEEN',1,'WA-U2'),($1,'120ml EXTRAIT DE PARFUM',1,'WA-U3')`, pid)
		t.Cleanup(func() {
			exec(`DELETE FROM orders`)
			exec(`DELETE FROM products WHERE id=$1`, pid)
			exec(`DELETE FROM bottle_sizes WHERE size IN ('33ml UNSEEN','44ml SALEONLY')`)
		})
		sizes := func(code int, body []byte) []api.BottleSize {
			t.Helper()
			if code != 200 {
				t.Fatalf("%d %s", code, body)
			}
			var r struct{ Data []api.BottleSize }
			if err := json.Unmarshal(body, &r); err != nil {
				t.Fatal(err)
			}
			return r.Data
		}
		var seeded int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM bottle_sizes`).Scan(&seeded); err != nil {
			t.Fatal(err)
		}
		list := sizes(admin("GET", "/bottle-sizes", ""))
		if len(list) != seeded+1 || list[0].Size != "33ml UNSEEN" || list[0].VariantCount != 2 || list[0].CountsAsBottle != nil {
			t.Fatalf("unset size must come first with its variant count: %+v", list[0])
		}
		for i := 1; i < len(list); i++ {
			if list[i].CountsAsBottle == nil {
				t.Fatalf("only the first is unset: %+v", list[i])
			}
			if i > 1 && list[i-1].Size > list[i].Size {
				t.Fatalf("not sorted by size at %d: %s > %s", i, list[i-1].Size, list[i].Size)
			}
			if list[i].Size == "120ml EXTRAIT DE PARFUM" && (list[i].VariantCount != 1 || !*list[i].CountsAsBottle) {
				t.Fatalf("120ml: %+v", list[i])
			}
		}
		// Setting a size changes a past day's count in the report.
		quickSale(2, outA, "2026-10-04", "33ml UNSEEN", 2)
		bottles := func() map[string]int {
			v, err := read.New(pool).WeeklyAchievement(ctx, true, nil, time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC))
			if err != nil {
				t.Fatal(err)
			}
			for _, o := range v.Outlets {
				if o.OutletId == outA {
					return o.Bottles
				}
			}
			t.Fatal("A missing")
			return nil
		}
		if b := bottles(); len(b) != 0 {
			t.Fatalf("unclassified size counted: %v", b)
		}
		list = sizes(admin("PUT", "/bottle-sizes", `{"size":"33ml UNSEEN","countsAsBottle":true}`))
		if list[0].Size == "33ml UNSEEN" || len(list) != seeded+1 {
			t.Fatalf("set size still unset first: %+v", list[0])
		}
		if b := bottles(); !reflect.DeepEqual(b, map[string]int{"2026-10-04": 2}) {
			t.Fatalf("after set true: %v", b)
		}
		sizes(admin("PUT", "/bottle-sizes", `{"size":"33ml UNSEEN","countsAsBottle":false}`))
		if b := bottles(); len(b) != 0 {
			t.Fatalf("after set false: %v", b)
		}
		var by *string
		if err := pool.QueryRow(ctx, `SELECT updated_by::text FROM bottle_sizes WHERE size='33ml UNSEEN'`).Scan(&by); err != nil || by == nil || *by != userID {
			t.Fatalf("updated_by=%v err=%v", by, err)
		}
		// A size known only from a sale line is accepted; a size known nowhere is 404.
		quickSale(3, outA, "2026-10-05", "44ml SALEONLY", 1)
		if code, body := admin("PUT", "/bottle-sizes", `{"size":"44ml SALEONLY","countsAsBottle":true}`); code != 200 {
			t.Fatalf("sale-line-only size: %d %s", code, body)
		}
		for name, c := range map[string]struct {
			body string
			code int
		}{
			"unknown":      {`{"size":"99ml NOPE","countsAsBottle":true}`, 404},
			"empty":        {`{"size":"  ","countsAsBottle":true}`, 400},
			"no flag":      {`{"size":"33ml UNSEEN"}`, 400},
			"bad json":     {`{`, 400},
			"too long":     {`{"size":"` + strings.Repeat("x", 101) + `","countsAsBottle":true}`, 400},
			"wrong casing": {`{"size":"33ML unseen","countsAsBottle":true}`, 404},
		} {
			if code, body := admin("PUT", "/bottle-sizes", c.body); code != c.code {
				t.Fatalf("%s: %d %s", name, code, body)
			}
		}
	})

	t.Run("only_catalogue_wide", func(t *testing.T) {
		reset()
		ticked := coverage.Coverage{OutletIDs: []string{outA, outB}}
		all := coverage.Coverage{All: true}
		reqs := [][3]string{
			{"GET", "/bottle-targets?month=2026-10", ""},
			{"PUT", "/bottle-targets", `{"month":"2026-10","items":[` + item(outA, 0, "") + `]}`},
			{"GET", "/bottle-sizes", ""},
			{"PUT", "/bottle-sizes", `{"size":"10ml ATOMIZER","countsAsBottle":false}`},
		}
		for _, r := range reqs {
			if code, body := call(r[0], r[1], r[2], "manager", ticked); code != 403 {
				t.Fatalf("manager with ticked outlets %s %s: %d %s", r[0], r[1], code, body)
			}
			if code, body := call(r[0], r[1], r[2], "cashier", coverage.Coverage{OutletIDs: []string{outA}}); code != 403 {
				t.Fatalf("cashier %s %s: %d %s", r[0], r[1], code, body)
			}
			if code, body := call(r[0], r[1], r[2], "manager", all); code != 200 {
				t.Fatalf("Semua Outlet manager %s %s: %d %s", r[0], r[1], code, body)
			}
		}
	})
}
