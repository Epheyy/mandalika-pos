package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/coverage"
)

func leadTimeReq(body string) *http.Request {
	rc := chi.NewRouteContext()
	rc.URLParams.Add("id", "outlet-a")
	r := httptest.NewRequest(http.MethodPut, "/outlets/outlet-a", strings.NewReader(body))
	ctx := context.WithValue(r.Context(), chi.RouteCtxKey, rc)
	ctx = context.WithValue(ctx, auth.CtxRole, "admin")
	ctx = context.WithValue(ctx, auth.CtxOutletID, "")
	ctx = context.WithValue(ctx, auth.CtxCoverage, coverage.Of("admin", "", nil, false))
	return r.WithContext(ctx)
}

// Out-of-range and fractional lead times are refused before any DB use; null and an
// absent key pass validation (they then reach the nil Write repo, so recover that).
func TestUpdateOutletLeadTimeBounds(t *testing.T) {
	for _, c := range []struct {
		body    string
		refused bool
		msg     bool
	}{
		{`{"name":"A","isActive":true,"leadTimeDays":0}`, true, true},
		{`{"name":"A","isActive":true,"leadTimeDays":61}`, true, true},
		{`{"name":"A","isActive":true,"leadTimeDays":2.5}`, true, false},
		{`{"name":"A","isActive":true,"leadTimeDays":null}`, false, false},
		{`{"name":"A","isActive":true}`, false, false},
		{`{"name":"A","isActive":true,"leadTimeDays":60}`, false, false},
	} {
		w := httptest.NewRecorder()
		func() {
			defer func() { _ = recover() }() // validation passed, nil repo reached
			(&Handlers{}).UpdateOutlet(w, leadTimeReq(c.body))
		}()
		if c.refused != (w.Code == http.StatusBadRequest) {
			t.Errorf("%s: got %d %s", c.body, w.Code, w.Body.String())
		}
		if c.msg && !strings.Contains(w.Body.String(), "Lead time harus 1–60 hari.") {
			t.Errorf("%s: wrong message %s", c.body, w.Body.String())
		}
	}
}
