package server

import (
	"net/http"
	"testing"
)

// The stock-io routes sit in the manage_inventory group. The route harness issues tokens with no
// permissions, so a cashier is refused (403) and a missing token is 401, both before any DB access.
func TestStockIORoutesNeedManageInventory(t *testing.T) {
	router, issue := newRouteHarness(t)
	const id = "22222222-2222-2222-2222-222222222222"
	for _, rt := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/inventory/stock-io"},
		{http.MethodPost, "/api/v1/inventory/stock-io"},
		{http.MethodGet, "/api/v1/inventory/stock-io/" + id},
		{http.MethodPut, "/api/v1/inventory/stock-io/" + id},
		{http.MethodPost, "/api/v1/inventory/stock-io/" + id + "/submit"},
		{http.MethodPost, "/api/v1/inventory/stock-io/" + id + "/approve"},
		{http.MethodPost, "/api/v1/inventory/stock-io/" + id + "/reject"},
		{http.MethodPost, "/api/v1/inventory/stock-io/" + id + "/cancel"},
	} {
		for _, tc := range []struct {
			name, token string
			want        int
		}{
			{"no token", "", http.StatusUnauthorized},
			{"cashier without manage_inventory", issue("cashier", adminUID), http.StatusForbidden},
		} {
			t.Run(rt.method+" "+rt.path+" "+tc.name, func(t *testing.T) {
				if rec := send(router, rt.method, rt.path, tc.token, ""); rec.Code != tc.want {
					t.Fatalf("status %d want %d body=%s", rec.Code, tc.want, rec.Body)
				}
			})
		}
	}
}
