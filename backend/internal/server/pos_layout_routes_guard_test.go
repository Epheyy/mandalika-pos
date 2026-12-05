package server

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/mandalika/pos-backend/internal/auth"
)

// Every /pos-layouts route must refuse callers without manage_settings. The guard runs before any
// database access, so the harness's lazy pool is enough. A route added under /pos-layouts outside
// the manage_settings group fails here.
func TestPosLayoutRoutesRequireManageSettings(t *testing.T) {
	router, _ := newRouteHarness(t)
	routes, ok := router.(chi.Routes)
	if !ok {
		t.Fatal("router does not expose its routes")
	}

	token := func(role string, perms ...string) string {
		t.Helper()
		tok, err := auth.IssueAccess(routeHarnessSecret, time.Hour, adminUID, role, "", perms)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	callers := []struct{ name, token string }{
		{"cashier", token("cashier", "create_order")},
		{"manager without manage_settings", token("manager", "view_reports")},
		{"manager with other management permissions", token("manager", "manage_inventory", "manage_customers", "manage_promotions")},
	}

	const uuid = "22222222-2222-2222-2222-222222222222"
	type route struct{ method, path string }
	var found []route
	err := chi.Walk(routes, func(method, pattern string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		pattern = strings.ReplaceAll(pattern, "/*", "")
		const prefix = "/api/v1/pos-layouts"
		if pattern == prefix || strings.HasPrefix(pattern, prefix+"/") {
			found = append(found, route{method, strings.ReplaceAll(pattern, "{id}", uuid)})
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	// The walk must really see the five routes (guards against a prefix typo making this vacuous).
	want := map[route]bool{
		{http.MethodGet, "/api/v1/pos-layouts"}:            false,
		{http.MethodPost, "/api/v1/pos-layouts"}:           false,
		{http.MethodPut, "/api/v1/pos-layouts/assign"}:     false,
		{http.MethodPut, "/api/v1/pos-layouts/" + uuid}:    false,
		{http.MethodDelete, "/api/v1/pos-layouts/" + uuid}: false,
	}
	for _, r := range found {
		if _, tracked := want[r]; tracked {
			want[r] = true
		}
	}
	for r, seen := range want {
		if !seen {
			t.Errorf("expected route not found by the walk: %s %s", r.method, r.path)
		}
	}
	if len(found) != len(want) {
		t.Errorf("found %d /pos-layouts routes %v, want exactly %d", len(found), found, len(want))
	}

	for _, r := range found {
		for _, c := range callers {
			rec := send(router, r.method, r.path, c.token, `{}`)
			// The message names the permission, so a route moved into another permission group
			// (which also answers 403) fails here.
			if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "missing permission: manage_settings") {
				t.Errorf("%s %s as %s = %d, want 403 'missing permission: manage_settings' (body %s)", r.method, r.path, c.name, rec.Code, rec.Body)
			}
		}
	}
}
