package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/coverage"
)

// Deleting a customer is admin-only on the REAL router: a manager who may read and edit
// customers is refused before any database access.
func TestCustomerDeleteRouteAdminOnly(t *testing.T) {
	router, issue := newRouteHarness(t)
	const outlet = "44444444-4444-4444-8444-444444444444"
	const path = "/api/v1/customers/22222222-2222-2222-2222-222222222222"
	const adminMsg = "Hanya admin yang bisa menghapus pelanggan."

	token := func(role string, perms []string, cov coverage.Coverage) string {
		t.Helper()
		tok, err := auth.IssueAccessCov(routeHarnessSecret, time.Hour, adminUID, role, outlet, perms, 0, cov)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	call := func(method, tok string) (int, string) {
		t.Helper()
		rec := send(router, method, path, tok, `{}`)
		var out struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out.Error
	}

	perms := []string{"manage_customers"}
	manager := token("manager", perms, coverage.Coverage{All: true})
	for who, tok := range map[string]string{
		"all-outlets manager":  manager,
		"covered-only manager": token("manager", perms, coverage.Coverage{OutletIDs: []string{outlet}}),
	} {
		if code, msg := call(http.MethodDelete, tok); code != http.StatusForbidden || msg != adminMsg {
			t.Errorf("DELETE as %s = %d %q, want 403 %q", who, code, msg, adminMsg)
		}
	}
	if code, _ := call(http.MethodDelete, token("cashier", perms, coverage.Coverage{})); code != http.StatusForbidden {
		t.Errorf("DELETE as cashier = %d, want 403", code)
	}

	// An admin reaches the handler (it may fail later on the unreachable database), and the
	// manager may still edit.
	for who, c := range map[string]struct{ method, tok string }{
		"DELETE as admin": {http.MethodDelete, issue("admin", adminUID)},
		"PUT as manager":  {http.MethodPut, manager},
	} {
		if code, msg := call(c.method, c.tok); code == http.StatusForbidden || code == http.StatusNotFound || code == http.StatusMethodNotAllowed {
			t.Errorf("%s = %d %q, must reach its handler", who, code, msg)
		}
	}
}
