package handlers

import (
	"testing"

	"github.com/mandalika/pos-backend/internal/coverage"
)

// A write lands at the request's active outlet. Only an outlet-bound role falls back to its
// home: an admin (or all-outlets manager) with no X-Outlet-Id is in the combined view and must
// pick an outlet first, home outlet or not (owner, 2026-12-04).
func TestWriteOutlet(t *testing.T) {
	for _, c := range []struct {
		name         string
		active, role string
		home         string
		allOutlets   bool
		want         string
	}{
		{"admin with home, no header", "", "admin", covA, false, ""},
		{"admin with home, header", covB, "admin", covA, false, covB},
		{"admin without home, no header", "", "admin", "", false, ""},
		{"admin without home, header", covB, "admin", "", false, covB},
		{"all-outlets manager, no header", "", "manager", "", true, ""},
		{"all-outlets manager, header", covB, "manager", "", true, covB},
		{"manager, active outlet", covB, "manager", covA, false, covB},
		{"manager, stale token without outlet", "", "manager", covA, false, covA},
		{"cashier, active outlet", covA, "cashier", covA, false, covA},
		{"cashier, stale token without outlet", "", "cashier", covA, false, covA},
	} {
		cov := coverage.Of(c.role, c.home, nil, c.allOutlets)
		if got := writeOutlet(c.active, c.home, cov); got != c.want {
			t.Errorf("%s: writeOutlet = %q, want %q", c.name, got, c.want)
		}
	}
}
