package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/coverage"
)

// maxReq is a PUT with a body; the restricted Manajer covers only covA.
func maxReq(path, query, body string) *http.Request {
	r := httptest.NewRequest(http.MethodPut, path+query, strings.NewReader(body))
	ctx := context.WithValue(r.Context(), auth.CtxRole, "manager")
	ctx = context.WithValue(ctx, auth.CtxOutletID, covA)
	ctx = context.WithValue(ctx, auth.CtxCoverage, coverage.Coverage{OutletIDs: []string{covA}})
	return r.WithContext(ctx)
}

const maxBody = `{"productId":"00000000-0000-4000-8f30-0000000000f1","variantSize":"std","maxLevel":-1}`

// The Maks save answers before the body or the DB is touched when the outlet is missing or uncovered.
func TestSetOutletMaxScope(t *testing.T) {
	h := &Handlers{}
	for _, c := range []struct {
		name, query, body, want string
		code                    int
	}{
		{"no id", "", maxBody, "id outlet wajib", 400},
		{"uncovered outlet", "?id=" + covB, maxBody, "outlet not permitted", 403},
		{"negative max on a covered outlet", "?id=" + covA, maxBody, "Maks harus 0 atau lebih.", 400},
	} {
		w := httptest.NewRecorder()
		h.SetOutletMax(w, maxReq("/inventory/outlet-max", c.query, c.body))
		if w.Code != c.code || !strings.Contains(w.Body.String(), c.want) {
			t.Errorf("%s: got %d %s, want %d %q", c.name, w.Code, w.Body.String(), c.code, c.want)
		}
	}
}

// R11: the PAR save gets the same coverage check as Maks.
func TestSetOutletParScope(t *testing.T) {
	w := httptest.NewRecorder()
	(&Handlers{}).SetOutletPar(w, maxReq("/inventory/outlet-par", "?id="+covB, `{"productId":"00000000-0000-4000-8f30-0000000000f1","variantSize":"std","parLevel":5}`))
	if w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), "outlet not permitted") {
		t.Errorf("got %d %s, want 403 outlet not permitted", w.Code, w.Body.String())
	}
}
