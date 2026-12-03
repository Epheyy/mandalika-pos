package handlers

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// irLevelsSubtests covers the Stok rendah / Stok berlebih read (slice 2, Task 5): the outstanding
// "Diminta" quantity counted once along a request's life, and the list, sort, summary and paging.
func irLevelsSubtests(t *testing.T, e *irEnv, rd *read.Repo) {
	wr := &write.Repo{Pool: e.pool}
	ctx := e.ctx
	now := time.Now()
	day := func(n int) time.Time { return irDay("", now, n) }
	mid := func(d time.Time) time.Time { return d.Add(12 * time.Hour) }
	ip := func(n int) *int { return &n }
	must := func(t *testing.T, err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	// named inserts a product with variant "std" and a searchable name.
	named := func(name string) string {
		id := e.id()
		e.exec(`INSERT INTO products(id,name) VALUES($1,$2)`, id, name)
		e.exec(`INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'std',1000,0,$2)`, id, "IRLV"+id[len(id)-6:])
		return id
	}
	inTx := func(t *testing.T, f func(tx pgx.Tx) error) {
		t.Helper()
		tx, err := e.pool.Begin(ctx)
		must(t, err)
		defer tx.Rollback(ctx)
		must(t, f(tx))
		must(t, tx.Commit(ctx))
	}
	warehouse := e.id()
	e.exec(`INSERT INTO warehouses(id,name) VALUES($1,'IR LV gudang')`, warehouse)
	whStock := func(p string, qty int) {
		e.exec(`INSERT INTO warehouse_variant_stock(warehouse_id,product_id,variant_size,stock) VALUES($1,$2,'std',$3)
		        ON CONFLICT (warehouse_id,product_id,variant_size) DO UPDATE SET stock=EXCLUDED.stock`, warehouse, p, qty)
	}
	create := func(t *testing.T, o, p string, qty int) (id string) {
		t.Helper()
		inTx(t, func(tx pgx.Tx) (err error) {
			id, err = wr.CreateRequisitionTx(ctx, tx, o, e.user, write.RequisitionInput{Items: []write.RequisitionItemInput{{ProductID: p, VariantSize: "std", RequestedQty: qty}}})
			return err
		})
		return id
	}
	submit := func(t *testing.T, o, id string) {
		t.Helper()
		inTx(t, func(tx pgx.Tx) error { return wr.SubmitRequisitionTx(ctx, tx, id, o, e.user) })
	}
	approve := func(t *testing.T, id string, qty int) {
		t.Helper()
		var item string
		must(t, e.pool.QueryRow(ctx, `SELECT id::text FROM stock_requisition_items WHERE requisition_id=$1`, id).Scan(&item))
		inTx(t, func(tx pgx.Tx) error {
			return wr.ApproveRequisitionTx(ctx, tx, id, "", "", write.RequisitionApproval{WarehouseID: warehouse, Items: []write.RequisitionApproveItem{{ItemID: item, ApprovedQty: qty}}})
		})
	}
	fulfil := func(t *testing.T, id string) (tid string) {
		t.Helper()
		inTx(t, func(tx pgx.Tx) (err error) { tid, _, err = wr.FulfilRequisitionTx(ctx, tx, id, "", ""); return err })
		return tid
	}
	// listed puts a high PAR on the key so it is always on the low list, then reads (stock, in transit, outstanding).
	listed := func(t *testing.T, o, p string) read.LevelRow {
		t.Helper()
		rows, _, _, err := rd.StockLevels(ctx, read.LevelsQuery{OutletID: o, Kind: read.LevelsLow, Now: now})
		must(t, err)
		for _, r := range rows {
			if r.ProductID == p {
				return r
			}
		}
		t.Fatalf("product %s not on the low list of %s (%d rows)", p, o, len(rows))
		return read.LevelRow{}
	}
	want := func(t *testing.T, step, o, p string, stock, transit, outstanding int) {
		t.Helper()
		r := listed(t, o, p)
		if r.Stock != stock || r.InTransit != transit || r.Outstanding != outstanding {
			t.Fatalf("%s: (stock, in transit, outstanding) = (%d, %d, %d), want (%d, %d, %d)", step, r.Stock, r.InTransit, r.Outstanding, stock, transit, outstanding)
		}
		if got, sum := r.Stock+r.InTransit+r.Outstanding, stock+transit+outstanding; got != sum {
			t.Fatalf("%s: sum = %d, want %d", step, got, sum)
		}
	}
	// keyed makes an outlet and a product whose stock row exists (0 on hand) and sits on the low list.
	keyed := func(t *testing.T, name string) (o, p string) {
		o, p = e.outlet(""), named(name)
		e.setStock(o, p, 0)
		must(t, wr.SetOutletPar(ctx, o, p, "std", ip(1000)))
		return o, p
	}

	t.Run("outstanding_walk_counted_once", func(t *testing.T) {
		o, p := keyed(t, "ZZ LV walk")
		whStock(p, 50)
		id := create(t, o, p, 5)
		want(t, "draft PB", o, p, 0, 0, 0)
		submit(t, o, id)
		want(t, "submitted", o, p, 0, 0, 5)
		approve(t, id, 4)
		want(t, "approved 4", o, p, 0, 0, 4)
		tid := fulfil(t, id)
		want(t, "fulfilled (transfer draft)", o, p, 0, 0, 4)
		must(t, wr.UpdateTransferDraft(ctx, tid, write.TransferCreate{
			Source: write.TransferLoc{Kind: "warehouse", ID: warehouse}, Dest: write.TransferLoc{Kind: "outlet", ID: o},
			Items: []write.TransferItemInput{{ProductID: p, VariantSize: "std", Qty: 3}}}))
		want(t, "draft edited to 3", o, p, 0, 0, 3)
		must(t, wr.SendTransfer(ctx, tid))
		want(t, "sent", o, p, 0, 3, 0)
		must(t, wr.ReceiveTransfer(ctx, tid, write.TransferReceive{Items: []write.TransferReceiveItem{{ProductID: p, VariantSize: "std", ReceivedQty: 3}}},
			write.ReceiveMeta{ReceivedVia: "backoffice"}))
		want(t, "received", o, p, 3, 0, 0)
	})

	t.Run("outstanding_cancelled_then_refulfilled", func(t *testing.T) {
		o, p := keyed(t, "ZZ LV refulfil")
		whStock(p, 50)
		id := create(t, o, p, 6)
		submit(t, o, id)
		approve(t, id, 4)
		tid := fulfil(t, id)
		want(t, "fulfilled", o, p, 0, 0, 4)
		must(t, wr.CancelTransfer(ctx, tid))
		want(t, "transfer cancelled", o, p, 0, 0, 4)
		fulfil(t, id)
		want(t, "fulfilled again", o, p, 0, 0, 4)
	})

	t.Run("outstanding_handmade_draft_and_excluded", func(t *testing.T) {
		a, p := keyed(t, "ZZ LV hand")
		b := e.outlet("")
		e.setStock(b, p, 0)
		must(t, wr.SetOutletPar(ctx, b, p, "std", ip(1000)))
		whStock(p, 50)
		draft := func(dest string, qty int) {
			_, err := wr.CreateTransfer(ctx, "", write.TransferCreate{
				Source: write.TransferLoc{Kind: "warehouse", ID: warehouse}, Dest: write.TransferLoc{Kind: "outlet", ID: dest},
				Items: []write.TransferItemInput{{ProductID: p, VariantSize: "std", Qty: qty}}})
			must(t, err)
		}
		draft(a, 7)
		want(t, "hand-made draft", a, p, 0, 0, 7)
		rejected := create(t, a, p, 3)
		submit(t, a, rejected)
		inTx(t, func(tx pgx.Tx) error { return wr.RejectRequisitionTx(ctx, tx, rejected, "", "", "tidak ada") })
		cancelled := create(t, a, p, 4)
		inTx(t, func(tx pgx.Tx) error { return wr.CancelRequisitionTx(ctx, tx, cancelled, a, "") })
		create(t, a, p, 5) // stays a draft
		want(t, "rejected, cancelled and draft PBs add nothing", a, p, 0, 0, 7)
		draft(b, 9)
		want(t, "draft into another outlet", a, p, 0, 0, 7)
		want(t, "the other outlet", b, p, 0, 0, 9)
	})

	t.Run("levels_new_outlet_and_override", func(t *testing.T) {
		x, y := e.outlet(""), e.outlet("")
		e.exec(`UPDATE outlets SET lead_time_days=7 WHERE id=$1`, x)
		var rows [2]read.LevelRow
		for i, o := range []string{x, y} {
			p := named(fmt.Sprintf("ZZ LV new %d", i))
			e.opening(o, p, "stock_count", 20, day(9))
			e.sale(o, p, 20, mid(day(1)))
			e.settle(o, p)
			rows[i] = listed(t, o, p)
		}
		if r := rows[1]; r.SellingDays != 10 || r.SoldLast30 != 20 || r.Levels.Target != 40 || r.Levels.Saran != 40 || r.LeadTimeDays != 3 {
			t.Fatalf("blank outlet = %+v, want 10 days, sold 20, Target 40, Saran 40, lead 3", r)
		}
		if r := rows[0]; r.Levels.Target != 48 || r.Levels.Saran != 48 || r.LeadTimeDays != 7 {
			t.Fatalf("override outlet = %+v, want Target 48, Saran 48, lead 7", r)
		}
	})

	// lvRow seeds a variant with an opening 40 days back, sold units two days ago and the live stock; PAR optional.
	lvRow := func(t *testing.T, o, name string, sold, stock int, par *int) string {
		t.Helper()
		p := named(name)
		e.opening(o, p, "stock_count", stock+sold, day(40))
		if sold > 0 {
			e.sale(o, p, sold, mid(day(2)))
		}
		e.settle(o, p)
		if par != nil {
			must(t, wr.SetOutletPar(ctx, o, p, "std", par))
		}
		return p
	}

	t.Run("levels_low_sort_summary_paging", func(t *testing.T) {
		o1, o2 := e.outlet(""), e.outlet("")
		e.exec(`UPDATE outlets SET name = 'ZZ LVS outlet 1' WHERE id = $1`, o1)
		e.exec(`UPDATE outlets SET name = 'ZZ LVS outlet 2' WHERE id = $1`, o2)
		// Days of inventory: A 2 in outlet 2 before B 2 in outlet 1 (only Saran, 35 over 18, puts A first); C1 and
		// C2 4 (tie on everything above the product name; C2 has the lower product id, so only the name puts C1
		// first); no sales last: the two "ZZ LVS E" rows (outlet 1, same name, PAR only; the size a row has the
		// higher product id, so only the size puts it first), then D (outlet 2).
		lvRow(t, o2, "ZZ LVS A", 60, 5, nil)
		lvRow(t, o1, "ZZ LVS B", 30, 2, nil)
		lvRow(t, o1, "ZZ LVS C2", 30, 4, nil)
		lvRow(t, o1, "ZZ LVS C1", 30, 4, nil)
		lvRow(t, o2, "ZZ LVS D", 0, 1, ip(5))
		for _, size := range []string{"b", "a"} {
			id := e.id()
			e.exec(`INSERT INTO products(id,name) VALUES($1,'ZZ LVS E')`, id)
			e.exec(`INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,$2,1000,0,$3)`, id, size, "IRLV"+id[len(id)-6:])
			e.exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock,par_level) VALUES($1,$2,$3,1,5)`, o1, id, size)
		}
		order := []string{"ZZ LVS A/std", "ZZ LVS B/std", "ZZ LVS C1/std", "ZZ LVS C2/std", "ZZ LVS E/a", "ZZ LVS E/b", "ZZ LVS D/std"}
		saran := []int{35, 18, 16, 16, 4, 4, 4}
		wantSum := read.LevelsSummary{Variants: 7, Outlets: 2, SaranUnits: 97}
		for i := range order {
			one := 1
			rows, total, sum, err := rd.StockLevels(ctx, read.LevelsQuery{AllOutlets: true, Kind: read.LevelsLow, Now: now, Search: "ZZ LVS", Offset: i, Limit: &one})
			must(t, err)
			if total != 7 || sum != wantSum || len(rows) != 1 {
				t.Fatalf("page %d: total %d sum %+v rows %d, want 7 %+v 1", i+1, total, sum, len(rows), wantSum)
			}
			if got := rows[0].ProductName + "/" + rows[0].VariantSize; got != order[i] || rows[0].Levels.Saran != saran[i] {
				t.Fatalf("page %d: %s Saran %d, want %s Saran %d", i+1, got, rows[0].Levels.Saran, order[i], saran[i])
			}
		}
		if rows, _, _, err := rd.StockLevels(ctx, read.LevelsQuery{AllOutlets: true, Kind: read.LevelsLow, Now: now, Search: "ZZ LVS", Offset: 9}); err != nil || len(rows) != 0 {
			t.Fatalf("offset past the end = %d rows, %v", len(rows), err)
		}
		// A negative offset is 0 and a negative limit is no rows (never a panic).
		neg := -1
		if rows, total, _, err := rd.StockLevels(ctx, read.LevelsQuery{AllOutlets: true, Kind: read.LevelsLow, Now: now, Search: "ZZ LVS", Offset: -3, Limit: &neg}); err != nil || len(rows) != 0 || total != 7 {
			t.Fatalf("negative limit = %d rows, total %d, %v; want 0 rows, total 7", len(rows), total, err)
		}
		two := 2
		if rows, _, _, err := rd.StockLevels(ctx, read.LevelsQuery{AllOutlets: true, Kind: read.LevelsLow, Now: now, Search: "ZZ LVS", Offset: -3, Limit: &two}); err != nil || len(rows) != 2 || rows[0].ProductName != "ZZ LVS A" {
			t.Fatalf("negative offset = %d rows, %v; want the first page", len(rows), err)
		}
	})

	t.Run("levels_over_rows", func(t *testing.T) {
		o := e.outlet("")
		for _, c := range []struct {
			name  string
			stock int
			max   *int
		}{{"ZZ LVO small", 7, ip(5)}, {"ZZ LVO big", 12, ip(5)}, {"ZZ LVO nomax", 99, nil}} {
			p := named(c.name)
			e.setStock(o, p, c.stock)
			if c.max != nil {
				must(t, wr.SetOutletMax(ctx, o, p, "std", c.max))
			}
		}
		rows, total, _, err := rd.StockLevels(ctx, read.LevelsQuery{OutletID: o, Kind: read.LevelsOver, Now: now})
		must(t, err)
		if total != 2 || len(rows) != 2 || rows[0].ProductName != "ZZ LVO big" || rows[0].Levels.Over != 7 || rows[1].ProductName != "ZZ LVO small" || rows[1].Levels.Over != 2 {
			t.Fatalf("over rows = %d (%+v), want big (7) then small (2)", total, rows)
		}
	})

	t.Run("levels_match_stock_health", func(t *testing.T) {
		o := e.outlet("")
		p := lvRow(t, o, "ZZ LVM row", 30, 4, nil)
		e.transfer("outlet", o, warehouse, p, "in_transit", 6)
		l := listed(t, o, p)
		health, _, _, err := rd.StockHealth(ctx, read.HealthQuery{OutletID: o, DeadDays: 90, Now: now})
		must(t, err)
		for _, h := range health {
			if h.ProductID == p {
				if h.Stock != l.Stock || h.InTransit != l.InTransit || h.SoldLast30 != l.SoldLast30 || h.SellingDays != l.SellingDays || l.InTransit != 6 {
					t.Fatalf("levels %+v differ from stock health %+v", l.HealthRow, h)
				}
				return
			}
		}
		t.Fatal("key missing from stock health")
	})
}

// irLevelsHTTPSubtests covers the Stok rendah / Stok berlebih list and CSV endpoints (slice 2, Task 6): scope,
// the fields a row carries (and never carries), and the CSV equal to the list.
func irLevelsHTTPSubtests(t *testing.T, e *irEnv, rd *read.Repo) {
	wr := &write.Repo{Pool: e.pool}
	ctx := e.ctx
	now := time.Now()
	day := func(n int) time.Time { return irDay("", now, n) }
	mid := func(d time.Time) time.Time { return d.Add(12 * time.Hour) }
	ip := func(n int) *int { return &n }
	secret := []byte("IR-INTEGRATION-SYNTHETIC-KEY-0123456789")
	h := &Handlers{Repo: rd, Write: wr}
	guard := mw.RequirePermission("manage_inventory")
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	router.With(guard).Get("/inventory/stock-levels", h.ListStockLevels)
	router.With(guard).Get("/inventory/stock-levels/export", h.ExportStockLevels)
	router.With(guard).Put("/inventory/outlet-par", h.SetOutletPar)
	token := func(role, outlet string, cov coverage.Coverage, perms ...string) string {
		tok, err := auth.IssueAccessCov(secret, time.Hour, e.id(), role, outlet, perms, 0, cov)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	do := func(tok, method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	get := func(tok, path string) *httptest.ResponseRecorder { return do(tok, http.MethodGet, path, "") }
	type rowJSON = map[string]any
	list := func(t *testing.T, tok, q string) ([]rowJSON, string) {
		t.Helper()
		w := get(tok, "/inventory/stock-levels?"+q)
		var resp struct {
			Data []rowJSON `json:"data"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &resp) != nil {
			t.Fatalf("list %s: %d %s", q, w.Code, w.Body.String())
		}
		return resp.Data, w.Body.String()
	}
	outletsOf := func(rows []rowJSON) map[string]bool {
		m := map[string]bool{}
		for _, r := range rows {
			m[r["outletId"].(string)] = true
		}
		return m
	}
	// named seeds a variant with 45 sold two days ago (1.5 a day over 30 selling days) and `stock` left.
	named := func(name, o string, stock int, par, max *int) string {
		id := e.id()
		e.exec(`INSERT INTO products(id,name) VALUES($1,$2)`, id, name)
		e.exec(`INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'std',1000,0,$2)`, id, "IRLH"+id[len(id)-6:])
		e.opening(o, id, "stock_count", stock+45, day(40))
		e.sale(o, id, 45, mid(day(2)))
		e.settle(o, id)
		if par != nil {
			if err := wr.SetOutletPar(ctx, o, id, "std", par); err != nil {
				t.Fatal(err)
			}
		}
		if max != nil {
			if err := wr.SetOutletMax(ctx, o, id, "std", max); err != nil {
				t.Fatal(err)
			}
		}
		return id
	}
	x, y := e.outlet(""), e.outlet("")
	// Target need(3+14+3 = 20 days) = 30; stock 4 and PAR 10 give Saran 26.
	lowX := named("ZZ LVH low", x, 4, ip(10), nil)
	named("ZZ LVH lowy", y, 4, ip(10), nil)
	overX := named("ZZ LVH over", x, 12, nil, ip(5))
	named("ZZ LVH overy", y, 12, nil, ip(5))
	admin := token("admin", "", coverage.Coverage{}, "manage_inventory")

	t.Run("levels_http_scope", func(t *testing.T) {
		rows, _ := list(t, admin, "kind=low&outletId=all&q=ZZ+LVH")
		if m := outletsOf(rows); len(m) != 2 || !m[x] || !m[y] {
			t.Fatalf("admin all = %v, want X and Y", m)
		}
		restricted := token("manager", x, coverage.Coverage{OutletIDs: []string{x}}, "manage_inventory")
		rows, _ = list(t, restricted, "kind=low&outletId=all&q=ZZ+LVH")
		if m := outletsOf(rows); len(m) != 1 || !m[x] {
			t.Fatalf("restricted manager all = %v, want only X", m)
		}
		for _, path := range []string{"/inventory/stock-levels", "/inventory/stock-levels/export"} {
			if w := get(restricted, path+"?kind=low&outletId="+y); w.Code != 403 {
				t.Fatalf("restricted manager naming uncovered Y on %s: %d %s, want 403", path, w.Code, w.Body.String())
			}
			for name, tok := range map[string]string{"admin": admin, "restricted manager": restricted} {
				if w := get(tok, path+"?kind=low&outletId=junk"); w.Code != 400 || !strings.Contains(w.Body.String(), "outletId tidak valid") {
					t.Fatalf("%s junk %s: %d %s", name, path, w.Code, w.Body.String())
				}
			}
			for _, kind := range []string{"foo", "", "LOW"} {
				if w := get(admin, path+"?kind="+kind); w.Code != 400 || !strings.Contains(w.Body.String(), "kind harus low atau over") {
					t.Fatalf("kind %q on %s: %d %s", kind, path, w.Code, w.Body.String())
				}
			}
		}
		allMgr := token("manager", x, coverage.Coverage{All: true}, "manage_inventory")
		rows, _ = list(t, allMgr, "kind=low&outletId="+y+"&q=ZZ+LVH")
		if m := outletsOf(rows); len(m) != 1 || !m[y] {
			t.Fatalf("all-outlets manager naming Y = %v, want only Y", m)
		}
		noPerm := token("manager", x, coverage.Coverage{OutletIDs: []string{x}})
		cashier := token("cashier", "", coverage.Coverage{}, "manage_inventory")
		for _, c := range []struct{ tok, path string }{
			{noPerm, "/inventory/stock-levels?kind=low"}, {noPerm, "/inventory/stock-levels/export?kind=low"},
			{cashier, "/inventory/stock-levels?kind=low"}, {cashier, "/inventory/stock-levels?kind=low&outletId=all"},
			{cashier, "/inventory/stock-levels/export?kind=low"},
		} {
			if w := get(c.tok, c.path); w.Code != 403 {
				t.Fatalf("%s: %d, want 403", c.path, w.Code)
			}
		}
		// Task 3 carry-over: a restricted manager who covers X still saves PAR on X; an uncovered Y is refused.
		par := `{"productId":"` + lowX + `","variantSize":"std","parLevel":10}`
		if w := do(restricted, http.MethodPut, "/inventory/outlet-par?id="+x, par); w.Code != 200 {
			t.Fatalf("covering manager saving PAR on X: %d %s, want 200", w.Code, w.Body.String())
		}
		if w := do(restricted, http.MethodPut, "/inventory/outlet-par?id="+y, par); w.Code != 403 {
			t.Fatalf("covering manager saving PAR on uncovered Y: %d, want 403", w.Code)
		}
	})

	t.Run("levels_http_fields", func(t *testing.T) {
		rows, raw := list(t, admin, "kind=low&outletId="+x+"&q=ZZ+LVH+low")
		if len(rows) != 1 {
			t.Fatalf("low rows = %d (%s), want 1", len(rows), raw)
		}
		r := rows[0]
		if r["productId"] != lowX || r["min"] != float64(10) || r["minSource"] != "par" || r["saran"] != float64(26) || r["target"] != float64(30) {
			t.Fatalf("low row = %v, want min 10 par, target 30, saran 26", r)
		}
		if _, has := r["over"]; has {
			t.Fatalf("low row carries over: %v", r)
		}
		rows, raw = list(t, admin, "kind=over&outletId="+x+"&q=ZZ+LVH+over")
		if len(rows) != 1 || rows[0]["productId"] != overX || rows[0]["maxLevel"] != float64(5) || rows[0]["over"] != float64(7) {
			t.Fatalf("over rows = %s, want maxLevel 5 and over 7", raw)
		}
		for _, k := range []string{"min", "minSource", "target", "saran"} {
			if _, has := rows[0][k]; has {
				t.Fatalf("over row carries %s: %v", k, rows[0])
			}
		}
		// No money, and none of the probe-derived dead-stock fields (StockLevels skips those probes: they would be zero).
		for _, kind := range []string{"low", "over"} {
			all, _ := list(t, admin, "kind="+kind+"&outletId=all&q=ZZ+LVH")
			for _, row := range all {
				for k := range row {
					lk := strings.ToLower(k)
					for _, bad := range []string{"cost", "value", "price", "margin", "lastsoldat", "dayssincesale", "dead", "stockedsince", "lastcountedat", "timezone"} {
						if strings.Contains(lk, bad) {
							t.Fatalf("%s row has key %q", kind, k)
						}
					}
				}
			}
		}
	})

	t.Run("levels_export_equals_list", func(t *testing.T) {
		headers := map[string]string{
			"low":  "outlet,produk,ukuran,sku,barcode,stok,min,sumber_min,dalam_perjalanan,diminta,jual_per_hari,hari_persediaan,saran",
			"over": "outlet,produk,ukuran,sku,barcode,stok,maks,lebih,jual_per_hari,hari_persediaan",
		}
		files := map[string]string{"low": "stok-rendah.csv", "over": "stok-berlebih.csv"}
		num := func(v any) string {
			if v == nil {
				return ""
			}
			return strconv.Itoa(int(v.(float64)))
		}
		str := func(v any) string {
			if v == nil {
				return ""
			}
			return v.(string)
		}
		for _, kind := range []string{"low", "over"} {
			q := "kind=" + kind + "&outletId=all&q=ZZ+LVH"
			rows, _ := list(t, admin, q)
			if len(rows) != 2 {
				t.Fatalf("%s rows = %d, want 2", kind, len(rows))
			}
			w := get(admin, "/inventory/stock-levels/export?"+q)
			if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") || !strings.Contains(w.Header().Get("Content-Disposition"), files[kind]) {
				t.Fatalf("%s export: %d %v", kind, w.Code, w.Header())
			}
			recs, err := csv.NewReader(w.Body).ReadAll()
			if err != nil || len(recs) != len(rows)+1 {
				t.Fatalf("%s csv: %v, %d records", kind, err, len(recs))
			}
			if got := strings.Join(recs[0], ","); got != headers[kind] {
				t.Fatalf("%s header = %s, want %s", kind, got, headers[kind])
			}
			for i, r := range rows {
				perDay := fmt.Sprintf("%.2f", r["soldLast30"].(float64)/r["sellingDays"].(float64))
				want := []string{str(r["outletName"]), str(r["productName"]), str(r["variantSize"]), str(r["sku"]), str(r["barcode"]), num(r["stock"])}
				if kind == "low" {
					src := "hitung"
					if r["minSource"] == "par" {
						src = "PAR"
					}
					want = append(want, num(r["min"]), src, num(r["inTransit"]), num(r["outstanding"]), perDay, num(r["daysOfInventory"]), num(r["saran"]))
				} else {
					want = append(want, num(r["maxLevel"]), num(r["over"]), perDay, num(r["daysOfInventory"]))
				}
				if strings.Join(recs[i+1], "|") != strings.Join(want, "|") {
					t.Fatalf("%s csv row %d = %v, want %v", kind, i, recs[i+1], want)
				}
			}
		}
	})
}
