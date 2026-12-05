package handlers

import (
	"errors"
	"reflect"
	"sort"
	"testing"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/poslayout"
	"github.com/mandalika/pos-backend/internal/read"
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
		_ = pool.QueryRow(ctx, `SELECT count(*) FROM pos_layouts`).Scan(&n)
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
}
