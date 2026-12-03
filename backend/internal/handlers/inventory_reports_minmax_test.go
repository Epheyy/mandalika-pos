package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// irMinMaxSubtests holds the inventory min/max (slice 2) Postgres checks; later tasks add subtests here.
func irMinMaxSubtests(t *testing.T, ctx context.Context, pool *pgxpool.Pool) {
	t.Run("setting_reorder_days", func(t *testing.T) {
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
		triple := func() [3]int {
			t.Helper()
			s, err := rd.AppSettings(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if s.LeadTimeDays == nil || s.CoverDays == nil || s.SafetyDays == nil {
				t.Fatal("leadTimeDays/coverDays/safetyDays missing from AppSettings")
			}
			return [3]int{*s.LeadTimeDays, *s.CoverDays, *s.SafetyDays}
		}
		put := func(v map[string]any) error {
			raw, _ := json.Marshal(v)
			return wr.UpdateAppSettingsBy(ctx, "", true, raw)
		}
		// Read before any write here, so the migration DEFAULTs (not a forced UPDATE) are what is
		// checked. No earlier subtest touches these three columns.
		if got := triple(); got != [3]int{3, 14, 3} {
			t.Fatalf("defaults = %v, want [3 14 3]", got)
		}
		if err := put(map[string]any{"leadTimeDays": 5, "coverDays": 21, "safetyDays": 0}); err != nil {
			t.Fatal(err)
		}
		if got := triple(); got != [3]int{5, 21, 0} {
			t.Fatalf("after update = %v, want [5 21 0]", got)
		}
		if err := put(map[string]any{"taxEnabled": true}); err != nil {
			t.Fatal(err)
		}
		if got := triple(); got != [3]int{5, 21, 0} {
			t.Fatalf("after update without the keys = %v, want [5 21 0]", got)
		}
		if err := put(map[string]any{"leadTimeDays": 61}); err == nil {
			t.Fatal("leadTimeDays 61 must be refused")
		}
		if got := triple(); got != [3]int{5, 21, 0} {
			t.Fatalf("after refused 61 = %v, want [5 21 0]", got)
		}
		for _, q := range []string{
			`UPDATE app_settings SET cover_days=0 WHERE id=1`,
			`UPDATE outlets SET lead_time_days=0 WHERE id=(SELECT id FROM outlets LIMIT 1)`,
			`UPDATE outlet_variant_stock SET max_level=-1 WHERE ctid=(SELECT ctid FROM outlet_variant_stock LIMIT 1)`,
		} {
			_, err := pool.Exec(ctx, q)
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
				t.Fatalf("%s = %v, want SQLSTATE 23514", q, err)
			}
		}
	})
	t.Run("outlet_lead_time_present_only", func(t *testing.T) {
		rd := &read.Repo{Pool: pool}
		wr := &write.Repo{Pool: pool}
		id, err := wr.CreateOutlet(ctx, write.Outlet{Name: "ZZ Lead Time Outlet", IsActive: true})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(ctx, `DELETE FROM content_versions WHERE outlet_id=$1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM outlets WHERE id=$1`, id)
		})
		lead := func() (*int, bool) {
			t.Helper()
			list, _, err := rd.Outlets(ctx)
			if err != nil {
				t.Fatal(err)
			}
			for _, o := range list {
				if o.Id.String() == id {
					return o.LeadTimeDays, true
				}
			}
			t.Fatal("outlet missing from Outlets()")
			return nil, false
		}
		update := func(body string) {
			t.Helper()
			var o write.Outlet
			if err := json.Unmarshal([]byte(body), &o); err != nil {
				t.Fatal(err)
			}
			if err := wr.UpdateOutlet(ctx, id, o); err != nil {
				t.Fatal(err)
			}
		}
		if v, _ := lead(); v != nil {
			t.Fatalf("new outlet lead time = %d, want absent", *v)
		}
		// CreateOutlet with a value stores it (no other subtest covers the create path).
		var created write.Outlet
		if err := json.Unmarshal([]byte(`{"name":"ZZ Lead Time Created","isActive":true,"leadTimeDays":5}`), &created); err != nil {
			t.Fatal(err)
		}
		cid, err := wr.CreateOutlet(ctx, created)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(ctx, `DELETE FROM content_versions WHERE outlet_id=$1`, cid)
			_, _ = pool.Exec(ctx, `DELETE FROM outlets WHERE id=$1`, cid)
		})
		var stored *int
		if err := pool.QueryRow(ctx, `SELECT lead_time_days FROM outlets WHERE id=$1`, cid).Scan(&stored); err != nil || stored == nil || *stored != 5 {
			t.Fatalf("created outlet lead time = %v err %v, want 5", stored, err)
		}
		update(`{"name":"ZZ Lead Time Outlet","isActive":true,"leadTimeDays":7}`)
		if v, _ := lead(); v == nil || *v != 7 {
			t.Fatalf("after 7 = %v", v)
		}
		// An older Backoffice save: no leadTimeDays key at all.
		update(`{"name":"ZZ Lead Time Outlet","code":"ZZLT","isActive":true}`)
		if v, _ := lead(); v == nil || *v != 7 {
			t.Fatalf("after save without the key = %v, want 7", v)
		}
		// The activate/deactivate toggle body (outletToggleBody) carries no leadTimeDays either.
		update(`{"name":"ZZ Lead Time Outlet","code":"ZZLT","address":"","phone":"","logoUrl":null,"isActive":false,"timezone":"Asia/Jakarta"}`)
		if v, _ := lead(); v == nil || *v != 7 {
			t.Fatalf("after toggle body = %v, want 7", v)
		}
		update(`{"name":"ZZ Lead Time Outlet","isActive":true,"leadTimeDays":null}`)
		if v, _ := lead(); v != nil {
			t.Fatalf("after explicit null = %d, want absent", *v)
		}
		var isNull bool
		if err := pool.QueryRow(ctx, `SELECT lead_time_days IS NULL FROM outlets WHERE id=$1`, id).Scan(&isNull); err != nil || !isNull {
			t.Fatalf("column after null: isNull=%v err=%v", isNull, err)
		}
	})
	irMaxSubtests(t, ctx, pool)
}

// irMaxSubtests covers the Maks write path (Task 3).
func irMaxSubtests(t *testing.T, ctx context.Context, pool *pgxpool.Pool) {
	wr := &write.Repo{Pool: pool}
	rd := read.New(pool)
	// fixture: a fresh outlet (with its content_versions row) and a product with variant "std".
	fixture := func(t *testing.T) (outlet, product string) {
		t.Helper()
		var err error
		if outlet, err = wr.CreateOutlet(ctx, write.Outlet{Name: "ZZ Maks Outlet " + time.Now().Format("150405.000000"), IsActive: true}); err != nil {
			t.Fatal(err)
		}
		if err = pool.QueryRow(ctx, `INSERT INTO products(name) VALUES('ZZ Maks product') RETURNING id`).Scan(&product); err != nil {
			t.Fatal(err)
		}
		if _, err = pool.Exec(ctx, `INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'std',1000,0,$2)`, product, "ZZMAKS"+product[:8]); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = pool.Exec(ctx, `DELETE FROM outlet_variant_stock WHERE outlet_id=$1`, outlet)
			_, _ = pool.Exec(ctx, `DELETE FROM outlet_stock_seq WHERE outlet_id=$1`, outlet)
			_, _ = pool.Exec(ctx, `DELETE FROM content_versions WHERE outlet_id=$1`, outlet)
			_, _ = pool.Exec(ctx, `DELETE FROM outlets WHERE id=$1`, outlet)
			_, _ = pool.Exec(ctx, `DELETE FROM product_variants WHERE product_id=$1`, product)
			_, _ = pool.Exec(ctx, `DELETE FROM products WHERE id=$1`, product)
		})
		return outlet, product
	}
	ip := func(n int) *int { return &n }
	pair := func(t *testing.T, outlet, product string) (par, max *int) {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT par_level, max_level FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size='std'`, outlet, product).Scan(&par, &max); err != nil {
			t.Fatal(err)
		}
		return par, max
	}
	same := func(a, b *int) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }
	wantPair := func(t *testing.T, outlet, product string, par, max *int) {
		t.Helper()
		if gp, gm := pair(t, outlet, product); !same(gp, par) || !same(gm, max) {
			t.Fatalf("par/max = %v/%v, want %v/%v", gp, gm, par, max)
		}
	}
	setPar := func(outlet, product string, v *int) error { return wr.SetOutletPar(ctx, outlet, product, "std", v) }
	setMax := func(outlet, product string, v *int) error { return wr.SetOutletMax(ctx, outlet, product, "std", v) }

	t.Run("max_par_never_clear_each_other", func(t *testing.T) {
		o, p := fixture(t)
		must := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		must(setPar(o, p, ip(10)))
		must(setMax(o, p, ip(50)))
		wantPair(t, o, p, ip(10), ip(50))
		must(setPar(o, p, ip(12)))
		wantPair(t, o, p, ip(12), ip(50))
		must(setMax(o, p, nil))
		wantPair(t, o, p, ip(12), nil)
		must(setMax(o, p, ip(50)))
		must(setPar(o, p, nil))
		wantPair(t, o, p, nil, ip(50))
		// A Maks on a key with no row creates the lazy zero row.
		o2, p2 := fixture(t)
		must(setMax(o2, p2, ip(7)))
		var stock int
		var avail bool
		if err := pool.QueryRow(ctx, `SELECT stock, available FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size='std'`, o2, p2).Scan(&stock, &avail); err != nil || stock != 0 || !avail {
			t.Fatalf("new row stock=%d available=%v err=%v, want 0/true", stock, avail, err)
		}
		wantPair(t, o2, p2, nil, ip(7))
	})

	t.Run("max_par_refusals", func(t *testing.T) {
		o, p := fixture(t)
		if err := setPar(o, p, ip(10)); err != nil {
			t.Fatal(err)
		}
		if err := setMax(o, p, ip(50)); err != nil {
			t.Fatal(err)
		}
		if err := setMax(o, p, ip(5)); !errors.Is(err, write.ErrMaxBelowPar) {
			t.Fatalf("Maks 5 under PAR 10 = %v, want ErrMaxBelowPar", err)
		}
		if err := setPar(o, p, ip(60)); !errors.Is(err, write.ErrMaxBelowPar) {
			t.Fatalf("PAR 60 over Maks 50 = %v, want ErrMaxBelowPar", err)
		}
		wantPair(t, o, p, ip(10), ip(50))
		if err := setMax(o, p, ip(10)); err != nil {
			t.Fatalf("Maks = PAR must be accepted: %v", err)
		}
		wantPair(t, o, p, ip(10), ip(10))
		// Over HTTP the refusal is a 400 with the exact text.
		secret := []byte("IR-MAX-SYNTHETIC-KEY-0123456789-abcdef")
		h := &Handlers{Repo: rd, Write: wr}
		router := chi.NewRouter()
		router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
		router.Put("/inventory/outlet-max", h.SetOutletMax)
		router.Put("/inventory/outlet-par", h.SetOutletPar)
		tok, err := auth.IssueAccess(secret, time.Hour, "00000000-0000-4000-8f31-000000000001", "admin", "", []string{"manage_inventory"})
		if err != nil {
			t.Fatal(err)
		}
		put := func(path, body string) *httptest.ResponseRecorder {
			r := httptest.NewRequest(http.MethodPut, path+"?id="+o, strings.NewReader(body))
			r.Header.Set("Authorization", "Bearer "+tok)
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			return w
		}
		const text = "Maks harus sama atau lebih dari PAR."
		if w := put("/inventory/outlet-max", `{"productId":"`+p+`","variantSize":"std","maxLevel":9}`); w.Code != 400 || !strings.Contains(w.Body.String(), text) {
			t.Fatalf("HTTP Maks 9: %d %s", w.Code, w.Body.String())
		}
		if w := put("/inventory/outlet-par", `{"productId":"`+p+`","variantSize":"std","parLevel":11}`); w.Code != 400 || !strings.Contains(w.Body.String(), text) {
			t.Fatalf("HTTP PAR 11: %d %s", w.Code, w.Body.String())
		}
		if w := put("/inventory/outlet-max", `{"productId":"`+p+`","variantSize":"std","maxLevel":20}`); w.Code != 200 {
			t.Fatalf("HTTP Maks 20: %d %s", w.Code, w.Body.String())
		}
		wantPair(t, o, p, ip(10), ip(20))
	})

	t.Run("max_write_no_version_bump", func(t *testing.T) {
		o, p := fixture(t)
		version := func() string {
			t.Helper()
			var s string
			if err := pool.QueryRow(ctx, `SELECT COALESCE((SELECT to_jsonb(c)::text FROM content_versions c WHERE outlet_id=$1),'none')`, o).Scan(&s); err != nil {
				t.Fatal(err)
			}
			return s
		}
		seq := func() int64 {
			t.Helper()
			var n int64
			if err := pool.QueryRow(ctx, `SELECT COALESCE((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)`, o).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		v0, s0 := version(), seq()
		if err := setMax(o, p, ip(50)); err != nil {
			t.Fatal(err)
		}
		if version() != v0 || seq() != s0 {
			t.Fatalf("Maks save moved the content version or stock seq: %s -> %s, %d -> %d", v0, version(), s0, seq())
		}
		if err := setPar(o, p, ip(10)); err != nil {
			t.Fatal(err)
		}
		if version() == v0 {
			t.Fatal("PAR save must bump the content version")
		}
		if seq() != s0 {
			t.Fatalf("PAR save moved the stock seq: %d -> %d", s0, seq())
		}
		// A refused PAR save rolls back before its bump.
		v1 := version()
		if err := setPar(o, p, ip(60)); !errors.Is(err, write.ErrMaxBelowPar) {
			t.Fatalf("PAR 60 = %v, want ErrMaxBelowPar", err)
		}
		if version() != v1 {
			t.Fatal("a refused PAR save bumped the content version")
		}
	})

	t.Run("location_stock_carries_max", func(t *testing.T) {
		o, p := fixture(t)
		if err := setMax(o, p, ip(50)); err != nil {
			t.Fatal(err)
		}
		rows, err := rd.LocationStock(ctx, "outlet", o)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			if r.ProductId.String() == p && r.VariantSize == "std" {
				if v, err := r.MaxLevel.Get(); err != nil || v != 50 {
					t.Fatalf("maxLevel = %v (err %v), want 50", r.MaxLevel, err)
				}
				return
			}
		}
		t.Fatalf("variant missing from LocationStock (%d rows)", len(rows))
	})
}
