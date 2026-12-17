package handlers

import (
	"net/http"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/read"
)

// A stock count of a central warehouse is for people who manage inventory (admins pass as always). Changing
// one needs manage_inventory on top of the route's manage_stock_count; the write layer enforces it against the
// locked count row. Reading one needs manage_inventory only: the stock card links to counts. These helpers feed both.

// warehouseCountAccess reports whether the caller may reach warehouse counts.
func warehouseCountAccess(r *http.Request) bool {
	return auth.HasPermission(r.Context(), "manage_inventory")
}

// countScope is scope(r) that also hides warehouse counts from a caller without that access.
func countScope(r *http.Request) read.Scope {
	s := scope(r)
	s.NoWarehouseCounts = !warehouseCountAccess(r)
	return s
}

// countCacheKey is ckey(r) for a count read: the response depends on the warehouse access, so the two
// audiences never share a cached body.
func countCacheKey(r *http.Request) string {
	if warehouseCountAccess(r) {
		return ckey(r) + ":wh"
	}
	return ckey(r) + ":nowh"
}
