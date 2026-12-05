package handlers

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/poslayout"
	"github.com/mandalika/pos-backend/internal/read"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// POS layout setting (Tata Letak Kasir): table, repository writes and reads. Opt-in fresh synthetic
// cluster (port 26494, prefix PLY). Later tasks add routes and subtests below; every subtest sets its
// own preconditions (resetLayouts / ensureLayout / assignOnly) and none relies on an earlier one.
func TestPosLayoutsPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "PLY", 26494)
	const (
		outA   = "00000000-0000-4000-8f20-000000000001"
		outB   = "00000000-0000-4000-8f20-000000000002"
		outC   = "00000000-0000-4000-8f20-000000000003"
		adminU = "00000000-0000-4000-8f20-000000000011"
	)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO outlets(id,name,code,address,phone) VALUES
	  ($1,'PLY A','PLA','Jl. Kuta 1','0361 111'),($2,'PLY B','PLB',NULL,NULL),($3,'PLY C','PLC','Jl. Sanur 3','0361 333')`, outA, outB, outC)
	exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id)
	      VALUES($1,'ply-admin@example.invalid','x','PLY Admin','admin',NULL)`, adminU)

	rd, wr := read.New(pool), write.New(pool)
	versionOf := func(outlet string) int64 {
		var v int64
		if err := pool.QueryRow(ctx, `SELECT COALESCE(max(version),0) FROM content_versions WHERE outlet_id=$1`, outlet).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	assignedTo := func(outlet string) *string {
		var s *string
		if err := pool.QueryRow(ctx, `SELECT pos_layout_id::text FROM outlets WHERE id=$1`, outlet).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	versions := func() [3]int64 { return [3]int64{versionOf(outA), versionOf(outB), versionOf(outC)} }

	ids := func(n int) []uuid.UUID {
		out := make([]uuid.UUID, n)
		for i := range out {
			out[i] = uuid.New()
		}
		return out
	}
	buttons := func(vs []uuid.UUID) []api.PosQuickButton {
		out := make([]api.PosQuickButton, len(vs))
		for i, v := range vs {
			out[i] = api.PosQuickButton{VariantId: v}
		}
		return out
	}
	cfgWith := func(vs []uuid.UUID) api.PosLayoutConfig {
		c := poslayout.Standar()
		c.QuickButtons = buttons(vs)
		return c
	}

	// resetLayouts clears every layout (outlets fall back to unassigned via the FK).
	resetLayouts := func() { exec(`DELETE FROM pos_layouts`) }
	// ensureLayout gets or creates a layout by name through the repo and returns its id.
	ensureLayout := func(name string, isDefault bool) string {
		t.Helper()
		var id string
		err := pool.QueryRow(ctx, `SELECT id::text FROM pos_layouts WHERE lower(btrim(name))=lower($1)`, name).Scan(&id)
		if err == nil {
			return id
		}
		id, err = wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: name, Config: poslayout.Standar(), IsDefault: isDefault})
		if err != nil {
			t.Fatalf("ensureLayout %s: %v", name, err)
		}
		return id
	}
	// assignOnly resets every assignment, then puts exactly the listed outlets on the layout.
	assignOnly := func(layoutID string, outlets ...string) {
		t.Helper()
		exec(`UPDATE outlets SET pos_layout_id=NULL`)
		for _, o := range outlets {
			exec(`UPDATE outlets SET pos_layout_id=$1 WHERE id=$2`, layoutID, o)
		}
	}
	listOne := func(id string) api.PosLayout {
		t.Helper()
		l, err := rd.PosLayout(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	sortedOutlets := func(l api.PosLayout) []string {
		var s []string
		for _, o := range l.OutletIds {
			s = append(s, o.String())
		}
		sort.Strings(s)
		return s
	}
	wantConflict := func(err error, msg string) {
		t.Helper()
		var c *write.PosLayoutConflict
		if !errors.As(err, &c) || c.Msg != msg {
			t.Fatalf("err = %v, want conflict %q", err, msg)
		}
	}

	t.Run("create_lists_with_no_outlets", func(t *testing.T) {
		resetLayouts()
		before := versions()
		qs := ids(3)
		id, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Ramai", Config: cfgWith(qs)})
		if err != nil {
			t.Fatal(err)
		}
		list, err := rd.PosLayouts(ctx)
		if err != nil || len(list) != 1 {
			t.Fatalf("list = %v %v", list, err)
		}
		l := list[0]
		if l.Id.String() != id || l.Name != "Ramai" || l.Version != 1 || len(l.OutletIds) != 0 || l.IsDefault {
			t.Fatalf("listed = %+v", l)
		}
		var got []uuid.UUID
		for _, b := range l.Config.QuickButtons {
			got = append(got, b.VariantId)
		}
		if !reflect.DeepEqual(got, qs) {
			t.Fatalf("quick-button order not preserved: %v vs %v", got, qs)
		}
		if versions() != before {
			t.Fatalf("a plain create bumped versions: %v -> %v", before, versions())
		}
	})

	t.Run("standar_create_bumps_unassigned_outlets", func(t *testing.T) {
		resetLayouts()
		before := versions()
		std, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Standar", Config: poslayout.Standar(), IsDefault: true})
		if err != nil {
			t.Fatal(err)
		}
		after := versions()
		for i := range before {
			if after[i] <= before[i] {
				t.Fatalf("outlet %d not bumped: %v -> %v", i, before, after)
			}
		}
		for _, o := range []string{outA, outB, outC} {
			var set bool
			if err := pool.QueryRow(ctx, `SELECT (data_manifest->>'pos_layouts') IS NOT NULL FROM content_versions WHERE outlet_id=$1`, o).Scan(&set); err != nil || !set {
				t.Fatalf("manifest for %s lacks pos_layouts: %v %v", o, set, err)
			}
		}
		if got := sortedOutlets(listOne(std)); !reflect.DeepEqual(got, []string{outA, outB, outC}) {
			t.Fatalf("default outletIds = %v", got)
		}
		_, err = wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Standar 2", Config: poslayout.Standar(), IsDefault: true})
		wantConflict(err, "Tata letak Standar sudah ada.")
	})

	t.Run("name_unique_case_insensitive", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Ramai", false)
		_, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "  ramai ", Config: poslayout.Standar()})
		wantConflict(err, "Nama tata letak sudah dipakai.")
	})

	t.Run("invalid_config_is_validation_error", func(t *testing.T) {
		resetLayouts()
		_, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Banyak", Config: cfgWith(ids(25))})
		var ve *poslayout.Error
		if !errors.As(err, &ve) || ve.Code != "quick_buttons_max" {
			t.Fatalf("err = %v, want quick_buttons_max", err)
		}
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM pos_layouts`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("a refused create wrote %d rows", n)
		}
	})

	t.Run("assign_moves_and_bumps_exactly", func(t *testing.T) {
		resetLayouts()
		std := ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		assignOnly(ramai) // nobody on Ramai; everyone unassigned
		before := versions()
		if err := wr.AssignPosLayout(ctx, &ramai, []string{outA}); err != nil {
			t.Fatal(err)
		}
		after := versions()
		if after[0] <= before[0] || after[1] != before[1] || after[2] != before[2] {
			t.Fatalf("assign [A] bumps: %v -> %v", before, after)
		}
		if a := assignedTo(outA); a == nil || *a != ramai {
			t.Fatalf("A on %v", a)
		}
		before = after
		if err := wr.AssignPosLayout(ctx, &ramai, []string{outB}); err != nil {
			t.Fatal(err)
		}
		after = versions()
		if after[0] <= before[0] || after[1] <= before[1] || after[2] != before[2] {
			t.Fatalf("move to [B] bumps: %v -> %v", before, after)
		}
		if assignedTo(outA) != nil || assignedTo(outB) == nil {
			t.Fatal("A must drop to NULL and B move")
		}
		if err := wr.AssignPosLayout(ctx, &std, []string{outB}); err != nil {
			t.Fatal(err)
		}
		if assignedTo(outB) != nil {
			t.Fatal("assigning the default's id must leave the outlet NULL")
		}
	})

	t.Run("assign_back_to_default_bumps_only_moved_outlets", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		assignOnly(ramai, outA, outB)
		before := versions()
		if err := wr.AssignPosLayout(ctx, nil, []string{outA}); err != nil {
			t.Fatal(err)
		}
		after := versions()
		if after[0] <= before[0] || after[1] != before[1] || after[2] != before[2] {
			t.Fatalf("nil assign [A] bumps: %v -> %v", before, after)
		}
		if assignedTo(outA) != nil || assignedTo(outB) == nil {
			t.Fatal("A must return to NULL and B stay on Ramai")
		}
	})

	t.Run("saving_standar_leaves_assigned_outlets_alone", func(t *testing.T) {
		resetLayouts()
		std := ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		assignOnly(ramai, outB)
		before := versions()
		if err := wr.UpdatePosLayout(ctx, adminU, std, write.PosLayoutIn{Name: "Standar", Config: poslayout.Standar()}, listOne(std).Version); err != nil {
			t.Fatal(err)
		}
		after := versions()
		if after[1] != before[1] || after[0] <= before[0] || after[2] <= before[2] {
			t.Fatalf("Standar save bumps: %v -> %v (B is on Ramai and must not move)", before, after)
		}
	})

	t.Run("delete_leaves_content_versions_unchanged", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		spare := ensureLayout("Sementara", false)
		before := versions()
		if err := wr.DeletePosLayout(ctx, spare); err != nil {
			t.Fatal(err)
		}
		if after := versions(); after != before {
			t.Fatalf("delete bumped versions: %v -> %v", before, after)
		}
	})

	t.Run("update_stale_and_scope", func(t *testing.T) {
		resetLayouts()
		std := ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		assignOnly(ramai, outA)
		in := write.PosLayoutIn{Name: "Ramai", Config: cfgWith(ids(1))}
		wantConflict(wr.UpdatePosLayout(ctx, adminU, ramai, in, 99), "Tata letak ini sudah diubah di tempat lain. Muat ulang lalu ulangi.")
		before := versions()
		if err := wr.UpdatePosLayout(ctx, adminU, ramai, in, 1); err != nil {
			t.Fatal(err)
		}
		after := versions()
		if after[0] <= before[0] || after[1] != before[1] || after[2] != before[2] {
			t.Fatalf("Ramai update bumps: %v -> %v", before, after)
		}
		if v := listOne(ramai).Version; v != 2 {
			t.Fatalf("version = %d", v)
		}
		before = versions()
		if err := wr.UpdatePosLayout(ctx, adminU, std, write.PosLayoutIn{Name: "Standar", Config: poslayout.Standar()}, 1); err != nil {
			t.Fatal(err)
		}
		after = versions()
		if after[0] != before[0] || after[1] <= before[1] || after[2] <= before[2] {
			t.Fatalf("Standar update must bump the unassigned outlets only: %v -> %v", before, after)
		}
	})

	t.Run("delete_rules", func(t *testing.T) {
		resetLayouts()
		std := ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		spare := ensureLayout("Sementara", false)
		assignOnly(ramai, outA)
		wantConflict(wr.DeletePosLayout(ctx, std), "Tata letak Standar tidak bisa dihapus.")
		wantConflict(wr.DeletePosLayout(ctx, ramai), "Tata letak masih dipakai di 1 outlet. Pindahkan outletnya dulu.")
		if err := wr.DeletePosLayout(ctx, spare); err != nil {
			t.Fatal(err)
		}
		if _, err := rd.PosLayout(ctx, spare); !errors.Is(err, read.ErrNotFound) {
			t.Fatalf("deleted layout still readable: %v", err)
		}
	})

	t.Run("fifty_layout_cap", func(t *testing.T) {
		resetLayouts()
		exec(`INSERT INTO pos_layouts (name, config) SELECT 'Bulk ' || g, '{}'::jsonb FROM generate_series(1, 50) g`)
		defer exec(`DELETE FROM pos_layouts WHERE name LIKE 'Bulk %'`)
		_, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Satu lagi", Config: poslayout.Standar()})
		wantConflict(err, "Maksimal 50 tata letak.")
	})

	t.Run("listed_corrupt_config_shows_standar", func(t *testing.T) {
		for _, bad := range []string{`"x"`, `null`, `{}`} {
			resetLayouts()
			tmp := ensureLayout("Rusak", false)
			exec(`UPDATE pos_layouts SET config=$2::jsonb WHERE id=$1`, tmp, bad)
			list, err := rd.PosLayouts(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var found bool
			for _, l := range list {
				if l.Id.String() == tmp {
					found = true
					if !reflect.DeepEqual(l.Config, poslayout.Standar()) {
						t.Fatalf("config %s listed as %+v", bad, l.Config)
					}
				}
			}
			if !found {
				t.Fatalf("corrupt row %s not listed", bad)
			}
			exec(`DELETE FROM pos_layouts WHERE id=$1`, tmp)
		}
	})

	// ---- HTTP handlers: the real handlers behind the manage_settings guard ----
	key := []byte("PLY-SYNTHETIC-TEST-KEY")
	h := New(rd, nil, auth.NewStore(pool), wr, nil, nil, nil)
	tok := func(perms []string) string {
		role := "admin"
		if len(perms) == 1 && perms[0] == "view_reports" {
			role = "cashier" // admin passes every permission check; a plain role does not
		}
		s, err := auth.IssueAccess(key, time.Hour, adminU, role, "", perms)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: key}))
	router.Group(func(r chi.Router) {
		r.Use(mw.RequirePermission("manage_settings"))
		r.Get("/pos-layouts", h.ListPosLayouts)
		r.Post("/pos-layouts", h.CreatePosLayout)
		r.Put("/pos-layouts/assign", h.AssignPosLayout)
		r.Put("/pos-layouts/{id}", h.UpdatePosLayout)
		r.Delete("/pos-layouts/{id}", h.DeletePosLayout)
	})
	do := func(perms []string, method, path string, body any) (int, map[string]any) {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&buf).Encode(body); err != nil {
				t.Fatal(err)
			}
		}
		r := httptest.NewRequest(method, path, &buf)
		r.Header.Set("Authorization", "Bearer "+tok(perms))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	admin := []string{"manage_settings"}
	// standarMap is the Standar config as the JSON a client would send.
	standarMap := func() map[string]any {
		raw, err := json.Marshal(poslayout.Standar())
		if err != nil {
			t.Fatal(err)
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	layoutBody := func(name string, cfg map[string]any, extra map[string]any) map[string]any {
		m := map[string]any{"name": name, "config": cfg}
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	createVia := func(name string) (string, int) {
		t.Helper()
		code, body := do(admin, http.MethodPost, "/pos-layouts", layoutBody(name, standarMap(), nil))
		if code != http.StatusCreated {
			t.Fatalf("create %s = %d %v", name, code, body)
		}
		d := body["data"].(map[string]any)
		return d["id"].(string), int(d["version"].(float64))
	}

	t.Run("handler_requires_manage_settings", func(t *testing.T) {
		viewer := []string{"view_reports"}
		if code, _ := do(viewer, http.MethodGet, "/pos-layouts", nil); code != http.StatusForbidden {
			t.Fatalf("GET = %d, want 403", code)
		}
		if code, _ := do(viewer, http.MethodPost, "/pos-layouts", layoutBody("Pagi", standarMap(), nil)); code != http.StatusForbidden {
			t.Fatalf("POST = %d, want 403", code)
		}
	})

	t.Run("handler_create_201_returns_layout", func(t *testing.T) {
		resetLayouts()
		code, body := do(admin, http.MethodPost, "/pos-layouts", layoutBody("Pagi", standarMap(), nil))
		if code != http.StatusCreated {
			t.Fatalf("create = %d %v", code, body)
		}
		d := body["data"].(map[string]any)
		if d["id"] == nil || d["id"] == "" {
			t.Fatalf("no id: %v", d)
		}
		if d["version"] != float64(1) {
			t.Fatalf("version = %v, want 1", d["version"])
		}
		if d["config"].(map[string]any)["gridCols"] != float64(4) {
			t.Fatalf("config.gridCols = %v, want 4", d["config"])
		}
	})

	t.Run("handler_missing_arrays_are_stored_empty", func(t *testing.T) {
		arrays := []string{"categoryOrder", "hiddenCategoryIds", "productOrder", "quickButtons"}
		for name, mutate := range map[string]func(map[string]any){
			"omitted": func(m map[string]any) {
				for _, k := range arrays {
					delete(m, k)
				}
			},
			"null": func(m map[string]any) {
				for _, k := range arrays {
					m[k] = nil
				}
			},
		} {
			resetLayouts()
			cfg := standarMap()
			cfg["gridCols"] = 3 // not Standar's value: a fallback to Standar would show
			mutate(cfg)
			code, body := do(admin, http.MethodPost, "/pos-layouts", layoutBody("Kosong "+name, cfg, nil))
			if code != http.StatusCreated {
				t.Fatalf("%s: create = %d %v", name, code, body)
			}
			id := body["data"].(map[string]any)["id"].(string)
			var types string
			if err := pool.QueryRow(ctx, `SELECT concat_ws(',', jsonb_typeof(config->'categoryOrder'), jsonb_typeof(config->'hiddenCategoryIds'),
			  jsonb_typeof(config->'productOrder'), jsonb_typeof(config->'quickButtons')) FROM pos_layouts WHERE id=$1`, id).Scan(&types); err != nil {
				t.Fatal(err)
			}
			if types != "array,array,array,array" {
				t.Fatalf("%s: stored array types = %s, want all array (a null would read back as Standar)", name, types)
			}
			got := listOne(id)
			if got.Config.GridCols != 3 {
				t.Fatalf("%s: read back gridCols = %d, want 3 (fell back to Standar?)", name, got.Config.GridCols)
			}
			// the update path normalises too
			cfg2 := standarMap()
			cfg2["gridCols"] = 6
			mutate(cfg2)
			code, body = do(admin, http.MethodPut, "/pos-layouts/"+id, layoutBody("Kosong "+name, cfg2, map[string]any{"version": got.Version}))
			if code != http.StatusOK {
				t.Fatalf("%s: update = %d %v", name, code, body)
			}
			if g := listOne(id); g.Config.GridCols != 6 {
				t.Fatalf("%s: after update gridCols = %d, want 6", name, g.Config.GridCols)
			}
		}
	})

	t.Run("handler_422_carries_message", func(t *testing.T) {
		resetLayouts()
		cfg := standarMap()
		qb := make([]map[string]any, 25)
		for i := range qb {
			qb[i] = map[string]any{"variantId": uuid.NewString()}
		}
		cfg["quickButtons"] = qb
		code, body := do(admin, http.MethodPost, "/pos-layouts", layoutBody("Terlalu banyak", cfg, nil))
		if code != http.StatusUnprocessableEntity || fmt.Sprint(body["error"]) != "Maksimal 24 tombol cepat." {
			t.Fatalf("got %d %v, want 422 'Maksimal 24 tombol cepat.'", code, body)
		}
	})

	t.Run("handler_400_bad_uuid", func(t *testing.T) {
		cfg := standarMap()
		cfg["productOrder"] = []string{"not-a-uuid"}
		if code, body := do(admin, http.MethodPost, "/pos-layouts", layoutBody("UUID rusak", cfg, nil)); code != http.StatusBadRequest {
			t.Fatalf("got %d %v, want 400", code, body)
		}
	})

	t.Run("handler_update_needs_version", func(t *testing.T) {
		resetLayouts()
		id, ver := createVia("Pagi")
		code, body := do(admin, http.MethodPut, "/pos-layouts/"+id, layoutBody("Pagi", standarMap(), nil))
		if code != http.StatusBadRequest || fmt.Sprint(body["error"]) != "version wajib diisi" {
			t.Fatalf("no version: %d %v, want 400 'version wajib diisi'", code, body)
		}
		code, body = do(admin, http.MethodPut, "/pos-layouts/"+id, layoutBody("Pagi", standarMap(), map[string]any{"version": ver + 41}))
		if code != http.StatusConflict || !strings.Contains(fmt.Sprint(body["error"]), "sudah diubah di tempat lain") {
			t.Fatalf("stale version: %d %v, want 409 stale copy", code, body)
		}
		code, body = do(admin, http.MethodPut, "/pos-layouts/"+id, layoutBody("Pagi", standarMap(), map[string]any{"version": ver}))
		if code != http.StatusOK || body["data"].(map[string]any)["version"] != float64(ver+1) {
			t.Fatalf("good version: %d %v, want 200 and version %d", code, body, ver+1)
		}
	})

	t.Run("handler_assign_and_delete", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		ramai, _ := createVia("Ramai")
		assignOnly(ramai) // clean slate: nobody assigned
		if code, body := do(admin, http.MethodPut, "/pos-layouts/assign", map[string]any{"layoutId": ramai}); code != http.StatusBadRequest ||
			fmt.Sprint(body["error"]) != "outletIds wajib diisi" {
			t.Fatalf("assign without outletIds: %d %v, want 400 'outletIds wajib diisi'", code, body)
		}
		if code, body := do(admin, http.MethodPut, "/pos-layouts/assign", map[string]any{"layoutId": ramai, "outletIds": []string{outC}}); code != http.StatusOK {
			t.Fatalf("assign: %d %v, want 200", code, body)
		}
		if a := assignedTo(outC); a == nil || *a != ramai {
			t.Fatalf("outC assigned to %v, want %s", a, ramai)
		}
		code, body := do(admin, http.MethodDelete, "/pos-layouts/"+ramai, nil)
		if code != http.StatusConflict || !strings.Contains(fmt.Sprint(body["error"]), "masih dipakai di 1 outlet") {
			t.Fatalf("delete in use: %d %v, want 409 in-use copy", code, body)
		}
		if code, body := do(admin, http.MethodPut, "/pos-layouts/assign", map[string]any{"outletIds": []string{outC}}); code != http.StatusOK {
			t.Fatalf("assign to default: %d %v, want 200", code, body)
		}
		if code, body := do(admin, http.MethodDelete, "/pos-layouts/"+ramai, nil); code != http.StatusOK {
			t.Fatalf("delete freed: %d %v, want 200", code, body)
		}
	})

	// --- sync pull field posLayout ---
	pull := func(outlet string) syncpkg.PullBundle {
		t.Helper()
		b, err := syncpkg.New(pool, rd, nil, wr).Pull(ctx, read.Scope{OutletID: outlet}, outlet)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	t.Run("pull_fails_when_the_layout_read_fails", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		// Break only the layout read: every earlier pull query leaves pos_layouts alone.
		exec(`ALTER TABLE pos_layouts RENAME TO pos_layouts_broken`)
		defer exec(`ALTER TABLE pos_layouts_broken RENAME TO pos_layouts`)
		if _, err := syncpkg.New(pool, rd, nil, wr).Pull(ctx, read.Scope{OutletID: outA}, outA); err == nil {
			t.Fatal("a pos layout read error must fail the pull, not ship a snapshot without it")
		}
	})

	// scent seeds one product with the named sizes and returns the product id and size -> variant id.
	scent := func(name string, sizes ...string) (string, map[string]string) {
		t.Helper()
		var cat string
		if err := pool.QueryRow(ctx, `INSERT INTO categories(name) VALUES($1) RETURNING id::text`, name+" Cat").Scan(&cat); err != nil {
			t.Fatal(err)
		}
		vs := make([]write.Variant, len(sizes))
		for i, sz := range sizes {
			vs[i] = write.Variant{Size: sz, Price: 100000, SKU: name + "-" + sz}
		}
		pid, err := wr.CreateProduct(ctx, outA, write.Product{Name: name, Brand: "PLY", CategoryID: cat, Sellable: true, IsActive: true, Variants: vs})
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]string{}
		rows, err := pool.Query(ctx, `SELECT size, id::text FROM product_variants WHERE product_id=$1`, pid)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var sz, id string
			if err := rows.Scan(&sz, &id); err != nil {
				t.Fatal(err)
			}
			out[sz] = id
		}
		return pid, out
	}
	// ramaiWith (re)creates Ramai with the given quick-button variants and assigns it to outA only.
	ramaiWith := func(vs ...string) string {
		t.Helper()
		exec(`DELETE FROM pos_layouts WHERE lower(name)='ramai'`)
		var ids []uuid.UUID
		for _, v := range vs {
			ids = append(ids, uuid.MustParse(v))
		}
		id, err := wr.CreatePosLayout(ctx, adminU, write.PosLayoutIn{Name: "Ramai", Config: cfgWith(ids)})
		if err != nil {
			t.Fatal(err)
		}
		assignOnly(id, outA)
		return id
	}

	t.Run("pull_resolves_assigned_then_default", func(t *testing.T) {
		resetLayouts()
		std := ensureLayout("Standar", true)
		ramai := ensureLayout("Ramai", false)
		assignOnly(ramai, outA)
		got := pull(outA).PosLayout
		if got == nil || got.Id.String() != ramai || got.Name != "Ramai" {
			t.Fatalf("outA pull = %+v, want Ramai %s", got, ramai)
		}
		if got.QuickButtons == nil || got.CategoryOrder == nil || got.HiddenCategoryIds == nil || got.ProductOrder == nil {
			t.Fatalf("slices must be non-nil, got %+v", got)
		}
		if c := pull(outC).PosLayout; c == nil || c.Id.String() != std || c.Name != "Standar" {
			t.Fatalf("outC pull = %+v, want Standar %s", c, std)
		}
		exec(`UPDATE pos_layouts SET is_default=false WHERE id=$1`, std)
		defer exec(`UPDATE pos_layouts SET is_default=true WHERE id=$1`, std)
		if c := pull(outC).PosLayout; c != nil {
			t.Fatalf("no default and no assignment, yet the pull carries %+v", c)
		}
	})

	t.Run("pull_quick_buttons_resolved_in_order", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		pid, v := scent("Layout Scent", "M", "L")
		ramaiWith(v["L"], v["M"])
		got := pull(outA).PosLayout
		if got == nil || len(got.QuickButtons) != 2 {
			t.Fatalf("pull = %+v, want 2 buttons", got)
		}
		for i, want := range []string{"L", "M"} {
			b := got.QuickButtons[i]
			if b.VariantId.String() != v[want] || b.Size != want || b.ProductId.String() != pid {
				t.Fatalf("button %d = %+v, want size %s variant %s product %s", i, b, want, v[want], pid)
			}
		}
	})

	t.Run("pull_quick_button_survives_size_rename", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		pid, v := scent("Layout Rename", "M", "L")
		ramaiWith(v["M"])
		var cat string
		if err := pool.QueryRow(ctx, `SELECT category_id::text FROM products WHERE id=$1`, pid).Scan(&cat); err != nil {
			t.Fatal(err)
		}
		// Every variant is sent with its ID: an omitted variant would be deleted.
		err := wr.UpdateProduct(ctx, pid, write.Product{Name: "Layout Rename", Brand: "PLY", CategoryID: cat, Sellable: true, IsActive: true,
			Variants: []write.Variant{
				{ID: v["M"], Size: "M2", Price: 100000, SKU: "Layout Rename-M"},
				{ID: v["L"], Size: "L", Price: 100000, SKU: "Layout Rename-L"},
			}})
		if err != nil {
			t.Fatal(err)
		}
		got := pull(outA).PosLayout
		if got == nil || len(got.QuickButtons) != 1 || got.QuickButtons[0].Size != "M2" || got.QuickButtons[0].VariantId.String() != v["M"] {
			t.Fatalf("pull = %+v, want the same variant %s now sized M2", got, v["M"])
		}
	})

	t.Run("pull_drops_gone_buttons", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		_, keep := scent("Layout Keep", "S", "M", "L")
		off, offV := scent("Layout Off", "S")
		ramaiWith(keep["S"], offV["S"], keep["M"], keep["L"])
		if got := pull(outA).PosLayout; got == nil || len(got.QuickButtons) != 4 {
			t.Fatalf("before: %+v, want 4 buttons", got)
		}
		exec(`UPDATE products SET is_active=false WHERE id=$1`, off)
		got := pull(outA).PosLayout
		if got == nil || len(got.QuickButtons) != 3 {
			t.Fatalf("inactive product: %+v, want 3 buttons", got)
		}
		exec(`UPDATE product_variants SET is_active=false WHERE id=$1`, keep["M"])
		if got = pull(outA).PosLayout; got == nil || len(got.QuickButtons) != 2 {
			t.Fatalf("inactive variant: %+v, want 2 buttons", got)
		}
		exec(`UPDATE product_variants SET is_active=true WHERE id=$1`, keep["M"])
		exec(`DELETE FROM product_variants WHERE id=$1`, keep["M"])
		got = pull(outA).PosLayout
		if got == nil || len(got.QuickButtons) != 2 || got.QuickButtons[0].VariantId.String() != keep["S"] || got.QuickButtons[1].VariantId.String() != keep["L"] {
			t.Fatalf("deleted variant: %+v, want [S, L] in order", got)
		}
	})

	t.Run("pull_corrupt_config_serves_standar", func(t *testing.T) {
		resetLayouts()
		ensureLayout("Standar", true)
		ramai := ramaiWith()
		exec(`UPDATE pos_layouts SET config='"x"'::jsonb WHERE id=$1`, ramai)
		good, _ := json.Marshal(poslayout.Standar())
		defer exec(`UPDATE pos_layouts SET config=$2::jsonb WHERE id=$1`, ramai, string(good))
		if b := pull(outA); b.PosLayout != nil {
			t.Fatalf("corrupt config: the pull carries %+v, want nil (built-in Standar)", b.PosLayout)
		}
	})
}
