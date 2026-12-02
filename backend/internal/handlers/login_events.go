package handlers

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/service"
)

// Login-event retention runs inline from the list endpoint: at most once an hour per instance, bounded
// by a short context, errors only logged. (The sign-in path never purges.)
const (
	loginEventPurgeInterval = time.Hour
	loginEventPurgeBatch    = 1000
	loginEventPurgeBudget   = 2 * time.Second
	loginEventMaxQ          = 100
)

// maybePurgeLoginEvents deletes one batch of expired login_events if none ran in the last hour.
func (h *Handlers) maybePurgeLoginEvents(r *http.Request) {
	purge := h.loginPurge
	if purge == nil {
		if h.Store == nil {
			return
		}
		purge = h.Store.PurgeLoginEvents
	}
	now := time.Now().UnixNano()
	last := h.lastLoginPurge.Load()
	if now-last < int64(loginEventPurgeInterval) || !h.lastLoginPurge.CompareAndSwap(last, now) {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), loginEventPurgeBudget)
	defer cancel()
	if _, err := purge(ctx, loginEventPurgeBatch); err != nil {
		slog.Warn("login_events_purge_failed", "err", err)
	}
}

// LoginEvents is GET /login-events (view_login_history): Riwayat Login. The scope comes from the
// token only: an admin sees every row, anyone else only verified POS sign-ins at covered outlets.
func (h *Handlers) LoginEvents(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := read.LoginEventFilter{
		Result:   q.Get("result"),
		App:      q.Get("app"),
		OutletID: strings.ToLower(q.Get("outletId")),
		Q:        strings.TrimSpace(q.Get("q")),
	}
	if f.Result != "" && f.Result != "success" && f.Result != "failure" ||
		f.App != "" && f.App != "backoffice" && f.App != "pos" && f.App != "other" ||
		f.OutletID != "" && !service.IsCanonicalUUID(f.OutletID) ||
		utf8.RuneCountInString(f.Q) > loginEventMaxQ {
		httpx.Err(w, http.StatusBadRequest, "Filter tidak valid.")
		return
	}
	var ok1, ok2 bool
	f.From, ok1 = xoParseBound(q.Get("from"), false)
	f.To, ok2 = xoParseBound(q.Get("to"), true)
	if !ok1 || !ok2 {
		httpx.Err(w, http.StatusBadRequest, "Tanggal tidak valid.")
		return
	}
	role, _ := r.Context().Value(auth.CtxRole).(string)
	cov := auth.CoverageFrom(r.Context())
	if role == "admin" {
		f.Scope = read.LoginEventScope{Admin: true}
	} else {
		if f.OutletID != "" && !cov.Covers(f.OutletID) {
			httpx.Err(w, http.StatusForbidden, "Outlet di luar cakupan Anda.")
			return
		}
		f.Scope = read.LoginEventScope{AllOutlets: cov.All, OutletIDs: cov.OutletIDs}
	}
	h.maybePurgeLoginEvents(r)
	p, l := pageLimit(r)
	rows, total, err := h.Repo.LoginEvents(r.Context(), f, p, l)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	if rows == nil {
		rows = []api.LoginEvent{}
	}
	writeJSON(w, http.StatusOK, api.LoginEventListResponse{Data: rows, Meta: meta(total, p, l)})
}
