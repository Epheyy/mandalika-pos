package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// Inventory reports (Daftar Stok dead-stock flag, Stok per Outlet, Pergerakan totals). Read-only
// checks against the real schema. Opt-in fresh synthetic cluster (port 26492). Later tasks add
// their fixture and subtests here.
func TestInventoryReportsPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "IR", 26492)

	t.Run("setting_dead_stock_days", func(t *testing.T) {
		rd := &read.Repo{Pool: pool}
		wr := &write.Repo{Pool: pool}
		// The settings row is shared by every later subtest: put it back exactly as found.
		var orig string
		if err := pool.QueryRow(ctx, `SELECT to_jsonb(a)::text FROM app_settings a WHERE id=1`).Scan(&orig); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, `DELETE FROM app_settings WHERE id=1`); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, `INSERT INTO app_settings SELECT * FROM jsonb_populate_record(NULL::app_settings, $1::jsonb)`, orig); err != nil {
				t.Fatal(err)
			}
		})
		days := func() int {
			t.Helper()
			s, err := rd.AppSettings(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if s.DeadStockDays == nil {
				t.Fatal("deadStockDays missing from AppSettings")
			}
			return *s.DeadStockDays
		}
		put := func(v map[string]any) error {
			raw, _ := json.Marshal(v)
			return wr.UpdateAppSettingsBy(ctx, "", true, raw)
		}
		if got := days(); got != 90 {
			t.Fatalf("fresh row = %d, want 90", got)
		}
		if err := put(map[string]any{"deadStockDays": 120}); err != nil {
			t.Fatal(err)
		}
		if got := days(); got != 120 {
			t.Fatalf("after update = %d, want 120", got)
		}
		if err := put(map[string]any{"taxEnabled": true}); err != nil {
			t.Fatal(err)
		}
		if got := days(); got != 120 {
			t.Fatalf("after update without the key = %d, want 120", got)
		}
		if err := put(map[string]any{"deadStockDays": 400}); err == nil {
			t.Fatal("400 must be refused")
		}
		if got := days(); got != 120 {
			t.Fatalf("after refused 400 = %d, want 120", got)
		}
		_, err := pool.Exec(ctx, `UPDATE app_settings SET dead_stock_days=6 WHERE id=1`)
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("direct 6 = %v, want SQLSTATE 23514", err)
		}
	})

	e := newIREnv(t, ctx, pool)
	rd := read.New(pool)
	now := time.Now()
	mid := func(d time.Time) time.Time { return d.Add(12 * time.Hour) }
	day := func(n int) time.Time { return irDay("", now, n) }
	health := func(t *testing.T, outlet string, days int, deadOnly bool) map[string]read.HealthRow {
		t.Helper()
		rows, _, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: outlet, DeadDays: days, Now: now, DeadOnly: deadOnly})
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]read.HealthRow{}
		for _, r := range rows {
			out[r.ProductID] = r
		}
		return out
	}
	one := func(t *testing.T, rows map[string]read.HealthRow, pid string) read.HealthRow {
		t.Helper()
		r, ok := rows[pid]
		if !ok {
			t.Fatalf("no row for product %s in %d rows", pid, len(rows))
		}
		return r
	}
	var netOutlet, netProduct string // reused by the HTTP case

	t.Run("net_refund_and_void", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.deliver(o, p, 20, day(40))
		o1, i1 := e.sale(o, p, 5, mid(day(3)))
		e.refund(o, p, o1, i1, 2, mid(day(2)))
		o2, i2 := e.sale(o, p, 4, mid(day(1)))
		e.giveaway(o, p, o2, mid(day(1)))
		e.void(o, p, o2, i2, 4, true, now.Add(-time.Hour))
		e.voidGiveaway(o, p, o2, now.Add(-time.Hour))
		e.settle(o, p)
		r := one(t, health(t, o, 90, false), p)
		if r.SoldLast30 != 3 || r.Stock != 17 || r.SellingDays != 4 || r.Dead {
			t.Fatalf("row = %+v, want sold 3 stock 17 sellingDays 4 not dead", r)
		}
		if r.DaysSinceSale == nil || *r.DaysSinceSale != 3 {
			t.Fatalf("daysSinceSale = %v, want 3 (the voided sale is not the last sale)", r.DaysSinceSale)
		}
		netOutlet, netProduct = o, p
	})

	t.Run("net_voided_giveaway_is_not_movement", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.deliver(o, p, 10, day(200))
		o1, i1 := e.sale(o, p, 2, mid(day(10)))
		e.giveaway(o, p, o1, mid(day(10)))
		e.void(o, p, o1, i1, 2, false, now) // neither the sale nor its giveaway is restocked
		e.settle(o, p)
		r := one(t, health(t, o, 90, false), p)
		if r.SoldLast30 != 0 || r.LastSoldAt != nil || !r.Dead {
			t.Fatalf("row = %+v, want sold 0, never sold, dead (a voided giveaway is not movement)", r)
		}
	})

	t.Run("future_sale_clamps_days_since_sale", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.deliver(o, p, 10, day(40))
		e.sale(o, p, 1, now.Add(48*time.Hour)) // a tablet clock running ahead
		e.settle(o, p)
		r := one(t, health(t, o, 90, false), p)
		if r.DaysSinceSale == nil || *r.DaysSinceSale != 0 || r.SoldLast30 != 1 {
			t.Fatalf("row = %+v, want daysSinceSale 0 and sold 1", r)
		}
	})

	t.Run("net_void_skip_counted_drops_out", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.deliver(o, p, 10, day(200))
		o1, i1 := e.sale(o, p, 6, mid(day(10)))
		countID := e.id() // a count completed after the sale is what makes skip_counted the choice
		e.exec(`INSERT INTO stock_counts(id,name,status,outlet_id,completed_at) VALUES($1,'IR count','completed',$2,$3)`, countID, o, mid(day(9)))
		e.exec(`INSERT INTO stock_count_items(stock_count_id,product_id,product_name,variant_size,frozen_qty,actual_qty,difference) VALUES($1,$2,'IR','std',4,4,0)`, countID, p)
		e.void(o, p, o1, i1, 6, false, now) // skip_counted: the sale row stays, the stock is not restocked
		e.settle(o, p)
		r := one(t, health(t, o, 90, false), p)
		if r.SoldLast30 != 0 || r.LastSoldAt != nil || r.DaysSinceSale != nil || !r.Dead || r.Stock != 4 {
			t.Fatalf("row = %+v, want sold 0, never sold, dead, stock 4", r)
		}
		if r.SellingDays != 11 {
			t.Fatalf("sellingDays = %d, want 11 (a voided first sale still starts the clock)", r.SellingDays)
		}
	})

	t.Run("net_cross_outlet_return_lowers_seller", func(t *testing.T) {
		x, y, p := e.outlet(""), e.outlet(""), e.product()
		e.deliver(x, p, 10, day(40))
		e.deliver(y, p, 5, day(40))
		o1, i1 := e.sale(x, p, 3, mid(day(2)))
		e.refund(y, p, o1, i1, 1, mid(day(1))) // returned at Y
		e.settle(x, p)
		e.settle(y, p)
		if r := one(t, health(t, x, 90, false), p); r.SoldLast30 != 2 {
			t.Fatalf("X sold = %d, want 2", r.SoldLast30)
		}
		if r := one(t, health(t, y, 90, false), p); r.SoldLast30 != 0 || r.Stock != 6 {
			t.Fatalf("Y = %+v, want sold 0 stock 6", r)
		}
	})

	t.Run("giveaway_moves_but_never_sold", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.deliver(o, p, 10, day(200))
		e.giveaway(o, p, e.id(), mid(day(5)))
		e.giveaway(o, p, e.id(), mid(day(4)))
		e.settle(o, p)
		r := one(t, health(t, o, 90, false), p)
		if r.SoldLast30 != 2 || r.Dead || r.LastSoldAt != nil || r.DaysSinceSale != nil {
			t.Fatalf("row = %+v, want sold 2, not dead, never sold", r)
		}
	})

	t.Run("divisor_new_outlet_ten_days", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.opening(o, p, "stock_count", 50, day(9))
		e.sale(o, p, 20, mid(day(1)))
		e.settle(o, p)
		if r := one(t, health(t, o, 90, false), p); r.SellingDays != 10 || r.SoldLast30 != 20 {
			t.Fatalf("row = %+v, want sellingDays 10 sold 20", r)
		}
	})

	t.Run("divisor_backfill_does_not_count", func(t *testing.T) {
		o, p := e.outlet(""), e.product()
		e.opening(o, p, "backfill", 10, day(20))
		e.sale(o, p, 1, mid(day(4)))
		e.settle(o, p)
		if r := one(t, health(t, o, 90, false), p); r.SellingDays != 5 {
			t.Fatalf("sellingDays = %d, want 5", r.SellingDays)
		}
	})

	t.Run("divisor_wita_midnight", func(t *testing.T) {
		o, p := e.outlet("Asia/Makassar"), e.product()
		at := time.Date(2026, 6, 14, 16, 10, 0, 0, time.UTC) // 00:10 on the 15th in WITA, still the 14th in WIB
		e.opening(o, p, "stock_count", 5, at)
		e.settle(o, p)
		rows, _, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: o, DeadDays: 90, Now: time.Date(2026, 6, 15, 15, 30, 0, 0, time.UTC)})
		if err != nil || len(rows) != 1 || rows[0].SellingDays != 1 {
			t.Fatalf("rows = %+v, err = %v, want sellingDays 1", rows, err)
		}
	})

	t.Run("dead_boundary_day_n", func(t *testing.T) {
		o, atN, atN1 := e.outlet(""), e.product(), e.product()
		e.deliver(o, atN, 5, day(90))
		e.deliver(o, atN1, 5, day(89))
		e.settle(o, atN)
		e.settle(o, atN1)
		rows := health(t, o, 90, false)
		if !one(t, rows, atN).Dead || one(t, rows, atN1).Dead {
			t.Fatalf("day 90 dead = %v, day 89 dead = %v, want true/false", rows[atN].Dead, rows[atN1].Dead)
		}
	})

	t.Run("dead_spell_rules", func(t *testing.T) {
		o := e.outlet("")
		fresh, redeliver, topup, zeroThenNew, zeroThenOld, noLedger := e.product(), e.product(), e.product(), e.product(), e.product(), e.product()
		e.deliver(o, fresh, 10, day(10))
		e.deliver(o, redeliver, 8, day(200))
		e.sale(o, redeliver, 8, mid(day(150)))
		e.deliver(o, redeliver, 6, day(5))
		e.deliver(o, topup, 8, day(200))
		e.deliver(o, topup, 4, day(5))
		e.opening(o, zeroThenNew, "backfill", 0, day(300))
		e.deliver(o, zeroThenNew, 4, day(20))
		e.opening(o, zeroThenOld, "backfill", 0, day(300))
		e.deliver(o, zeroThenOld, 4, day(95))
		for _, p := range []string{fresh, redeliver, topup, zeroThenNew, zeroThenOld} {
			e.settle(o, p)
		}
		e.setStock(o, noLedger, 3)
		rows := health(t, o, 90, false)
		for name, c := range map[string]struct {
			pid  string
			dead bool
		}{
			"new variant": {fresh, false}, "redelivery after stock-out": {redeliver, false}, "top-up of never-empty stock": {topup, true},
			"0->0 opening then recent delivery": {zeroThenNew, false}, "0->0 opening then old delivery": {zeroThenOld, true}, "no ledger row": {noLedger, false},
		} {
			if got := one(t, rows, c.pid).Dead; got != c.dead {
				t.Errorf("%s: dead = %v, want %v", name, got, c.dead)
			}
		}
	})

	t.Run("dead_only_order_paging_and_scope", func(t *testing.T) {
		o, inactive := e.outlet(""), e.outlet("")
		a, b, c, d, young := e.product(), e.product(), e.product(), e.product(), e.product()
		e.deliver(o, a, 2, day(200)) // never sold, stocked 200 days
		e.deliver(o, b, 3, day(300)) // never sold, stocked 300 days: first
		e.deliver(o, c, 9, day(400))
		e.sale(o, c, 6, mid(day(150))) // sold 150 days ago, 3 left
		e.deliver(o, d, 9, day(400))
		e.sale(o, d, 4, mid(day(120))) // sold 120 days ago, 5 left
		e.deliver(o, young, 5, day(10))
		for _, p := range []string{a, b, c, d, young} {
			e.settle(o, p)
		}
		e.deliver(inactive, a, 7, day(200))
		e.settle(inactive, a)
		e.exec(`UPDATE outlets SET is_active=false WHERE id=$1`, inactive)
		countID := e.id()
		e.exec(`INSERT INTO stock_counts(id,name,status,outlet_id,completed_at) VALUES($1,'IR count','completed',$2,$3)`, countID, o, day(30))
		e.exec(`INSERT INTO stock_count_items(stock_count_id,product_id,product_name,variant_size,frozen_qty,actual_qty,difference) VALUES($1,$2,'IR','std',2,2,0)`, countID, a)

		rows, total, sum, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: o, DeadDays: 90, Now: now, DeadOnly: true})
		if err != nil || total != 4 || len(rows) != 4 {
			t.Fatalf("total = %d rows = %d err = %v, want 4 dead rows", total, len(rows), err)
		}
		for i, want := range []string{b, a, c, d} { // never sold by spell start, then by days since the last sale
			if rows[i].ProductID != want {
				t.Fatalf("row %d = %s, want %s", i, rows[i].ProductID, want)
			}
		}
		if sum != (read.HealthSummary{Variants: 4, Units: 13, Outlets: 1}) {
			t.Fatalf("summary = %+v, want 4 variants 13 units 1 outlet", sum)
		}
		if rows[0].StockedSince == nil || !rows[0].StockedSince.Equal(day(300)) {
			t.Fatalf("stockedSince = %v, want %v", rows[0].StockedSince, day(300))
		}
		if rows[1].LastCountedAt == nil || !rows[1].LastCountedAt.Equal(day(30)) || rows[0].LastCountedAt != nil {
			t.Fatalf("lastCountedAt = %v / %v", rows[1].LastCountedAt, rows[0].LastCountedAt)
		}
		lim := 2
		page, total, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: o, DeadDays: 90, Now: now, DeadOnly: true, Offset: 1, Limit: &lim})
		if err != nil || total != 4 || len(page) != 2 || page[0].ProductID != a || page[1].ProductID != c {
			t.Fatalf("page = %+v total %d err %v, want a,c of 4", page, total, err)
		}
		if found, _, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: o, DeadDays: 90, Now: now, DeadOnly: true, Search: "IRSKU" + b[len(b)-4:]}); err != nil || len(found) != 1 || found[0].ProductID != b {
			t.Fatalf("search = %+v, %v", found, err)
		}
		// An explicit all-outlets read skips inactive outlets; a named inactive outlet still answers.
		all, _, _, err := rd.StockHealth(ctx, read.HealthQuery{AllOutlets: true, DeadDays: 90, Now: now, DeadOnly: true})
		if err != nil {
			t.Fatal(err)
		}
		var mine, theirs int
		for _, r := range all {
			switch r.OutletID {
			case o:
				mine++
			case inactive:
				theirs++
			}
		}
		if mine != 4 || theirs != 0 {
			t.Fatalf("all outlets: %d rows of the active outlet, %d of the inactive one, want 4 and 0", mine, theirs)
		}
		if named, _, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: inactive, DeadDays: 90, Now: now, DeadOnly: true}); err != nil || len(named) != 1 {
			t.Fatalf("named inactive outlet = %+v, %v", named, err)
		}
		if _, _, _, err := rd.StockHealth(ctx, read.HealthQuery{DeadDays: 90, Now: now}); err == nil {
			t.Fatal("no outlet and no explicit all-outlets must be an error, never every outlet")
		}
	})

	var transitWarehouse string
	t.Run("in_transit_only_in_transit_to_dest", func(t *testing.T) {
		a, p := e.outlet(""), e.product()
		src, w := e.id(), e.id()
		e.exec(`INSERT INTO warehouses(id,name) VALUES($1,'IR source'),($2,'IR dest')`, src, w)
		for status, qty := range map[string]int{"in_transit": 4, "draft": 9, "completed": 7, "cancelled": 5} {
			e.transfer("outlet", a, src, p, status, qty)
		}
		e.transfer("warehouse", w, src, p, "in_transit", 6)
		r := one(t, health(t, a, 90, false), p)
		if r.InTransit != 4 || r.Stock != 0 {
			t.Fatalf("row = %+v, want inTransit 4 on a key with no stock row", r)
		}
		for _, c := range []struct {
			typ, id string
			want    int
		}{{"outlet", a, 4}, {"warehouse", w, 6}} {
			m, err := rd.InTransit(ctx, c.typ, c.id)
			if err != nil || len(m) != 1 || m[[2]string{p, "std"}] != c.want {
				t.Fatalf("InTransit(%s) = %v, %v, want %d", c.typ, m, err, c.want)
			}
		}
		transitWarehouse = w
	})

	t.Run("http_stock_health", func(t *testing.T) {
		secret := []byte("IR-INTEGRATION-SYNTHETIC-KEY-0123456789")
		h := &Handlers{Repo: rd}
		router := chi.NewRouter()
		router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
		router.With(mw.RequirePermission("manage_inventory")).Get("/inventory/stock-health", h.GetStockHealth)
		token := func(role, outlet string, perms ...string) string {
			tok, err := auth.IssueAccess(secret, time.Hour, e.id(), role, outlet, perms)
			if err != nil {
				t.Fatal(err)
			}
			return tok
		}
		get := func(tok, outletHeader, q string) *httptest.ResponseRecorder {
			r := httptest.NewRequest(http.MethodGet, "/inventory/stock-health?"+q, nil)
			r.Header.Set("Authorization", "Bearer "+tok)
			if outletHeader != "" {
				r.Header.Set("X-Outlet-Id", outletHeader)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			return w
		}
		loc := func(typ, id string) string { return "locationType=" + typ + "&locationId=" + id }
		admin := token("admin", "", "manage_inventory")

		w := get(admin, "", loc("outlet", netOutlet))
		var resp api.StockHealthResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &resp) != nil {
			t.Fatalf("admin read: %d %s", w.Code, w.Body.String())
		}
		if resp.DeadDays != 90 || resp.SavedDeadDays != 90 || resp.WindowDays != 30 || len(resp.Data) != 1 {
			t.Fatalf("response = %+v", resp)
		}
		row := resp.Data[0]
		// The handler reads the clock itself: derive the expected days from the clock at assertion time.
		age := int(irDay("", time.Now(), 0).Sub(irDay("", mid(day(3)), 0)).Hours()/24 + 0.5)
		if row.ProductId.String() != netProduct || row.SoldLast30 == nil || *row.SoldLast30 != 3 || row.DaysOfInventory == nil || *row.DaysOfInventory != 17*(age+1)/3 ||
			row.Dead == nil || *row.Dead || row.LastSoldAt == nil || row.DaysSinceSale == nil || *row.DaysSinceSale != age {
			t.Fatalf("row = %+v, want sold 3, 17*(%d+1)/3 days of inventory, last sold %d days ago", row, age, age)
		}
		if w := get(admin, "", loc("outlet", netOutlet)+"&deadDays=120"); w.Code != 200 || !strings.Contains(w.Body.String(), `"deadDays":120`) || !strings.Contains(w.Body.String(), `"savedDeadDays":90`) {
			t.Fatalf("deadDays=120: %d %s", w.Code, w.Body.String())
		}
		for _, bad := range []string{"6", "366", "abc", "0"} {
			if w := get(admin, "", loc("outlet", netOutlet)+"&deadDays="+bad); w.Code != 400 || !strings.Contains(w.Body.String(), "Batas stok mati harus 7–365 hari.") {
				t.Fatalf("deadDays=%s: %d %s", bad, w.Code, w.Body.String())
			}
		}
		mgr := token("manager", netOutlet, "manage_inventory")
		if w := get(mgr, netOutlet, loc("outlet", netOutlet)); w.Code != 200 {
			t.Fatalf("manager own outlet: %d %s", w.Code, w.Body.String())
		}
		other := e.outlet("")
		if w := get(mgr, netOutlet, loc("outlet", other)); w.Code != 403 {
			t.Fatalf("manager other outlet: %d", w.Code)
		}
		if w := get(token("manager", netOutlet), netOutlet, loc("outlet", netOutlet)); w.Code != 403 {
			t.Fatalf("without manage_inventory: %d", w.Code)
		}
		w = get(admin, "", loc("warehouse", transitWarehouse))
		var raw struct {
			Data []map[string]any `json:"data"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &raw) != nil || len(raw.Data) != 1 || len(raw.Data[0]) != 3 || raw.Data[0]["inTransit"] != float64(6) {
			t.Fatalf("warehouse: %d %s, want one row with productId, variantSize and inTransit only", w.Code, w.Body.String())
		}
	})

	irDeadStockSubtests(t, e, rd)

	// Last: its direct-UPDATE checks need the outlet and stock rows the fixtures above create.
	irMinMaxSubtests(t, ctx, pool)
	irLevelsSubtests(t, e, rd)
	irLevelsHTTPSubtests(t, e, rd)
}
