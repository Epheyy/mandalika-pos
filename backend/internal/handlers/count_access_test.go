package handlers

import "testing"

// The count reads are cached per outlet scope; a body that includes warehouse counts must never be served to a
// caller without manage_inventory, so the two audiences get different cache keys.
func TestCountCacheKeySeparatesWarehouseAccess(t *testing.T) {
	spv := scopeReq("manager", "manage_stock_count")
	inv := scopeReq("manager", "manage_stock_count", "manage_inventory")
	admin := scopeReq("admin")
	if countCacheKey(spv) == countCacheKey(inv) {
		t.Fatal("SPV and inventory manager share a cache key")
	}
	if !countScope(spv).NoWarehouseCounts || countScope(inv).NoWarehouseCounts || countScope(admin).NoWarehouseCounts {
		t.Fatal("countScope hides warehouse counts from the wrong callers")
	}
	if scope(spv).NoWarehouseCounts {
		t.Fatal("the shared scope() must keep its zero value")
	}
}
