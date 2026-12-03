package handlers

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/bizday"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
)

// irDeadStockSubtests are the cross-outlet dead-stock list and CSV checks of the inventory reports
// gate. Each case isolates its rows with a name tag, because the gate database is shared with the
// earlier subtests and "all outlets" reads every outlet they built.
func irDeadStockSubtests(t *testing.T, e *irEnv, rd *read.Repo) {
	now := time.Now()
	mid := func(d time.Time) time.Time { return d.Add(12 * time.Hour) }
	day := func(n int) time.Time { return irDay("", now, n) }
	secret := []byte("IR-INTEGRATION-SYNTHETIC-KEY-0123456789")
	h := &Handlers{Repo: rd}
	guard := mw.RequirePermission("manage_inventory")
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	router.With(guard).Get("/inventory/dead-stock", h.ListDeadStock)
	router.With(guard).Get("/inventory/dead-stock/export", h.ExportDeadStock)
	router.With(guard).Get("/inventory/stock-health", h.GetStockHealth)

	token := func(role, outlet string, cov coverage.Coverage, perms ...string) string {
		tok, err := auth.IssueAccessCov(secret, time.Hour, e.id(), role, outlet, perms, 0, cov)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	get := func(tok, path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	list := func(t *testing.T, tok, q string) api.DeadStockResponse {
		t.Helper()
		w := get(tok, "/inventory/dead-stock?"+q)
		var resp api.DeadStockResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &resp) != nil {
			t.Fatalf("list %s: %d %s", q, w.Code, w.Body.String())
		}
		return resp
	}
	tagged := func(tag string) string {
		p := e.product()
		e.exec(`UPDATE products SET name=$2 WHERE id=$1`, p, tag+" "+p[len(p)-4:])
		return p
	}
	admin := token("admin", "", coverage.Coverage{}, "manage_inventory")

	x, y, z := e.outlet(""), e.outlet(""), e.outlet("")
	pn, ps, py, pq := tagged("IR3S"), tagged("IR3S"), tagged("IR3S"), tagged("IR3S")
	e.deliver(x, pn, 3, day(300)) // never sold, stocked 300 days
	e.deliver(x, ps, 9, day(400))
	e.sale(x, ps, 4, mid(day(150))) // sold 150 days ago, 5 left
	e.deliver(y, py, 2, day(200))   // never sold, stocked 200 days
	e.deliver(y, pq, 9, day(400))
	e.sale(y, pq, 3, mid(day(120))) // sold 120 days ago, 6 left
	for _, k := range [][2]string{{x, pn}, {x, ps}, {y, py}, {y, pq}} {
		e.settle(k[0], k[1])
	}
	src := e.id()
	e.exec(`INSERT INTO warehouses(id,name) VALUES($1,'IR3 source')`, src)
	e.transfer("outlet", x, src, ps, "in_transit", 4)
	e.exec(`UPDATE product_variants SET barcode='IR3BARCODE' WHERE product_id=$1`, pn)

	t.Run("list_sort_and_summary", func(t *testing.T) {
		want := []string{pn, py, ps, pq} // never sold by spell start, then by days since the last sale
		full := list(t, admin, "outletId=all&q=IR3S")
		if len(full.Data) != 4 || full.Meta.Total != 4 || full.DeadDays != 90 || full.SavedDeadDays != 90 {
			t.Fatalf("full = %+v", full)
		}
		if full.Summary != (api.DeadStockSummary{Variants: 4, Units: 16, Outlets: 2}) {
			t.Fatalf("summary = %+v, want 4 variants 16 units 2 outlets", full.Summary)
		}
		for i, p := range want {
			if full.Data[i].ProductId.String() != p {
				t.Fatalf("row %d = %s, want %s", i, full.Data[i].ProductId, p)
			}
		}
		if full.Data[0].LastSoldAt != nil || full.Data[0].DaysSinceSale != nil || !full.Data[0].StockedSince.Equal(day(300)) {
			t.Fatalf("never-sold row = %+v", full.Data[0])
		}
		for page := 1; page <= 4; page++ {
			resp := list(t, admin, "outletId=all&q=IR3S&limit=1&page="+strconv.Itoa(page))
			if len(resp.Data) != 1 || resp.Data[0].ProductId.String() != want[page-1] || resp.Meta.Total != 4 || resp.Summary != full.Summary {
				t.Fatalf("page %d = %+v", page, resp)
			}
		}
	})

	t.Run("list_matches_stock_health", func(t *testing.T) {
		row := list(t, admin, "outletId="+x+"&q=IR3S").Data
		var dead *api.DeadStockRow
		for i := range row {
			if row[i].ProductId.String() == ps {
				dead = &row[i]
			}
		}
		if dead == nil {
			t.Fatalf("no dead row for ps in %+v", row)
		}
		w := get(admin, "/inventory/stock-health?locationType=outlet&locationId="+x)
		var sh api.StockHealthResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &sh) != nil {
			t.Fatalf("stock health: %d %s", w.Code, w.Body.String())
		}
		var s *api.StockHealthRow
		for i := range sh.Data {
			if sh.Data[i].ProductId.String() == ps {
				s = &sh.Data[i]
			}
		}
		if s == nil {
			t.Fatal("no stock health row for ps")
		}
		hr, _, _, err := rd.StockHealth(context.Background(), read.HealthQuery{OutletID: x, DeadDays: 90, Now: now, Search: ""})
		if err != nil {
			t.Fatal(err)
		}
		stock := -1
		for _, r := range hr {
			if r.ProductID == ps {
				stock = r.Stock
			}
		}
		if dead.Stock != 5 || dead.Stock != stock || dead.InTransit != 4 || dead.InTransit != s.InTransit ||
			dead.LastSoldAt == nil || s.LastSoldAt == nil || !dead.LastSoldAt.Equal(*s.LastSoldAt) ||
			dead.DaysSinceSale == nil || s.DaysSinceSale == nil || *dead.DaysSinceSale != *s.DaysSinceSale {
			t.Fatalf("dead-stock %+v vs stock-health %+v (stock %d)", dead, s, stock)
		}
	})

	t.Run("list_last_counted_per_outlet", func(t *testing.T) {
		pc := tagged("IR3C")
		for _, o := range []string{x, y, z} {
			e.deliver(o, pc, 2, day(300))
			e.settle(o, pc)
		}
		count := func(outlet, status string, completed any) {
			id := e.id()
			e.exec(`INSERT INTO stock_counts(id,name,status,outlet_id,completed_at) VALUES($1,'IR3 count',$2,$3,$4)`, id, status, outlet, completed)
			e.exec(`INSERT INTO stock_count_items(stock_count_id,product_id,product_name,variant_size,frozen_qty,actual_qty,difference) VALUES($1,$2,'IR','std',2,2,0)`, id, pc)
		}
		count(x, "completed", day(30))
		count(y, "completed", day(20))
		count(z, "in_progress", nil)
		got := map[string]*time.Time{}
		for _, r := range list(t, admin, "outletId=all&q=IR3C").Data {
			got[r.OutletId.String()] = r.LastCountedAt
		}
		if len(got) != 3 || got[x] == nil || !got[x].Equal(day(30)) || got[y] == nil || !got[y].Equal(day(20)) || got[z] != nil {
			t.Fatalf("lastCountedAt per outlet = %v, want X day 30, Y day 20, Z absent", got)
		}
	})

	t.Run("list_scope", func(t *testing.T) {
		pp := tagged("IR3P")
		for _, o := range []string{x, y} {
			e.deliver(o, pp, 1, day(300))
			e.settle(o, pp)
		}
		outlets := func(resp api.DeadStockResponse) map[string]bool {
			m := map[string]bool{}
			for _, r := range resp.Data {
				m[r.OutletId.String()] = true
			}
			return m
		}
		if m := outlets(list(t, admin, "outletId=all&q=IR3P")); len(m) != 2 || !m[x] || !m[y] {
			t.Fatalf("admin all = %v, want X and Y", m)
		}
		restricted := token("manager", x, coverage.Coverage{OutletIDs: []string{x, z}}, "manage_inventory")
		if m := outlets(list(t, restricted, "outletId=all&q=IR3P")); len(m) != 1 || !m[x] {
			t.Fatalf("restricted manager all = %v, want only X", m)
		}
		// A covered outlet that is not the active one: the manager reads that outlet's rows.
		coversXY := token("manager", x, coverage.Coverage{OutletIDs: []string{x, y}}, "manage_inventory")
		if m := outlets(list(t, coversXY, "outletId="+y+"&q=IR3P")); len(m) != 1 || !m[y] {
			t.Fatalf("manager active X covering X,Y naming Y = %v, want only Y", m)
		}
		if w := get(restricted, "/inventory/dead-stock?q=IR3P&outletId="+y); w.Code != 403 {
			t.Fatalf("restricted manager naming uncovered Y: %d %s, want 403 from the auth layer", w.Code, w.Body.String())
		}
		// Behind the auth layer the handler itself clamps a named uncovered outlet to the active one.
		clamp := chi.NewRouter()
		clamp.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				c := context.WithValue(r.Context(), auth.CtxRole, "manager")
				c = context.WithValue(c, auth.CtxOutletID, x)
				c = context.WithValue(c, auth.CtxCoverage, coverage.Of("manager", x, []string{z}, false))
				next.ServeHTTP(w, r.WithContext(c))
			})
		})
		clamp.Get("/inventory/dead-stock", h.ListDeadStock)
		w := httptest.NewRecorder()
		clamp.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/inventory/dead-stock?q=IR3P&outletId="+y, nil))
		var clamped api.DeadStockResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &clamped) != nil {
			t.Fatalf("clamp: %d %s", w.Code, w.Body.String())
		}
		if m := outlets(clamped); len(m) != 1 || !m[x] {
			t.Fatalf("clamped = %v, want only X", m)
		}
		for name, tok := range map[string]string{"admin": admin, "restricted manager": restricted} {
			if w := get(tok, "/inventory/dead-stock?outletId=junk"); w.Code != 400 || !strings.Contains(w.Body.String(), "outletId tidak valid") {
				t.Fatalf("%s junk: %d %s", name, w.Code, w.Body.String())
			}
		}
		allMgr := token("manager", x, coverage.Coverage{All: true}, "manage_inventory")
		if m := outlets(list(t, allMgr, "outletId="+y+"&q=IR3P")); len(m) != 1 || !m[y] {
			t.Fatalf("all-outlets manager naming Y = %v, want only Y", m)
		}
		cashier := token("cashier", "", coverage.Coverage{}, "manage_inventory")
		for _, q := range []string{"", "?outletId=all", "?outletId=" + x} {
			if w := get(cashier, "/inventory/dead-stock"+q); w.Code != 403 {
				t.Fatalf("outlet-less cashier %q: %d %s, want 403", q, w.Code, w.Body.String())
			}
		}
		if w := get(cashier, "/inventory/dead-stock/export"); w.Code != 403 {
			t.Fatalf("outlet-less cashier export: %d", w.Code)
		}
	})

	t.Run("list_search_and_days", func(t *testing.T) {
		pd := tagged("IR3D")
		e.deliver(x, pd, 4, day(60))
		e.settle(x, pd)
		if n := len(list(t, admin, "outletId=all&q=IR3D").Data); n != 0 {
			t.Fatalf("60-day-old stock at 90 days = %d rows, want 0", n)
		}
		r30 := list(t, admin, "outletId=all&q=IR3D&deadDays=30")
		if len(r30.Data) != 1 || r30.DeadDays != 30 || r30.SavedDeadDays != 90 {
			t.Fatalf("deadDays=30 = %+v", r30)
		}
		if w := get(admin, "/inventory/dead-stock?outletId=all&deadDays=6"); w.Code != 400 || !strings.Contains(w.Body.String(), "Batas stok mati harus 7–365 hari.") {
			t.Fatalf("deadDays=6: %d %s", w.Code, w.Body.String())
		}
		byName := list(t, admin, "outletId=all&q=IR3S")
		bySku := list(t, admin, "outletId=all&q=IRSKU"+pn[len(pn)-4:])
		byBarcode := list(t, admin, "outletId=all&q=IR3BARCODE")
		if len(byName.Data) != 4 || len(bySku.Data) < 1 || bySku.Data[0].Sku == "" || len(byBarcode.Data) != 1 || byBarcode.Data[0].ProductId.String() != pn {
			t.Fatalf("name %d sku %d barcode %+v", len(byName.Data), len(bySku.Data), byBarcode.Data)
		}
	})

	t.Run("export_equals_list", func(t *testing.T) {
		resp := list(t, admin, "outletId=all&q=IR3S")
		w := get(admin, "/inventory/dead-stock/export?outletId=all&q=IR3S")
		if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") ||
			!strings.Contains(w.Header().Get("Content-Disposition"), `filename="stok-mati.csv"`) {
			t.Fatalf("export: %d %v", w.Code, w.Header())
		}
		recs, err := csv.NewReader(w.Body).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		wantHead := "outlet,produk,ukuran,sku,barcode,stok,dalam_perjalanan,terakhir_terjual,hari_sejak_terjual,terakhir_dihitung"
		if len(recs) != 1+len(resp.Data) || strings.Join(recs[0], ",") != wantHead {
			t.Fatalf("csv = %v", recs)
		}
		zone := bizday.Zone("Asia/Jakarta")
		date := func(ts *time.Time) string {
			if ts == nil {
				return ""
			}
			return ts.In(zone).Format("2006-01-02")
		}
		for i, row := range resp.Data {
			days := ""
			if row.DaysSinceSale != nil {
				days = strconv.Itoa(*row.DaysSinceSale)
			}
			bc := ""
			if row.Barcode != nil {
				bc = *row.Barcode
			}
			want := []string{row.OutletName, row.ProductName, row.VariantSize, row.Sku, bc, strconv.Itoa(row.Stock),
				strconv.Itoa(row.InTransit), date(row.LastSoldAt), days, date(row.LastCountedAt)}
			if strings.Join(recs[i+1], "|") != strings.Join(want, "|") {
				t.Fatalf("csv row %d = %v, want %v", i, recs[i+1], want)
			}
		}
	})
}
