package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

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
		// A fresh migration default; the row may have been touched by an earlier subtest only through this one.
		if _, err := pool.Exec(ctx, `UPDATE app_settings SET lead_time_days=3, cover_days=14, safety_days=3 WHERE id=1`); err != nil {
			t.Fatal(err)
		}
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
}
