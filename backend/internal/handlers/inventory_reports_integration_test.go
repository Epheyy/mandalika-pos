package handlers

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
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
}
