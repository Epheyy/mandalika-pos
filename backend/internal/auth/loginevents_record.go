package auth

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/clientip"
)

// loginEventSink is the login-history surface the Login handler needs.
type loginEventSink interface {
	RecordLoginEvent(ctx context.Context, ev LoginEvent) error
	VerifyLoginTerminal(ctx context.Context, deviceID, outletID string) (code string, ok bool, err error)
	PurgeLoginEvents(ctx context.Context, limit int) (int64, error)
}

// noopLoginSink is used by a Handler built without a Store (tests).
type noopLoginSink struct{}

func (noopLoginSink) RecordLoginEvent(context.Context, LoginEvent) error { return nil }
func (noopLoginSink) VerifyLoginTerminal(context.Context, string, string) (string, bool, error) {
	return "", false, nil
}
func (noopLoginSink) PurgeLoginEvents(context.Context, int) (int64, error) { return 0, nil }

// ev returns the login-history sink: the test override, else the Store (never a
// nil *Store inside the interface), else a no-op.
func (h *Handler) ev() loginEventSink {
	if h.events != nil {
		return h.events
	}
	if h.Store != nil {
		return h.Store
	}
	return noopLoginSink{}
}

// Caps on failure rows, so a flood of bad logins cannot flood the table. Successes are never capped.
const (
	loginEventTimeout   = 2 * time.Second
	loginFailRowWindow  = 15 * time.Minute
	loginRefusalRowCap  = 5   // rate_limited rows per IP+email key and window
	loginLockedRowCap   = 5   // account_locked rows per email per window
	loginIPFailRowCap   = 30  // failure rows per IP bucket per window
	loginGlobalFailCap  = 500 // failure rows across all IPs per window
	loginLockedKeyPfx   = "lh:locked:"
	loginPurgeInterval  = time.Hour
	loginPurgeBatchSize = 1000
)

// loginOutcome is what one Login branch tells recordLogin.
type loginOutcome struct {
	success  bool
	reason   LoginReason
	user     *User // the matched account, nil when none
	refusals int64 // rate_limited only: how many attempts over the limit
}

// recordLogin writes one login event (subject to the failure caps). It never
// panics and never fails the sign-in; logs carry only the error and reason code.
func (h *Handler) recordLogin(r *http.Request, req loginReq, o loginOutcome) {
	defer func() {
		if rec := recover(); rec != nil {
			slog.Error("login_event_panic", "type", fmt.Sprintf("%T", rec))
		}
	}()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), loginEventTimeout)
	defer cancel()
	if !o.success && !h.failureAllowed(ctx, r, req.Email, o) {
		slog.Warn("login_event_capped", "reason", string(o.reason))
		return
	}
	ev := LoginEvent{
		Success:   o.success,
		Reason:    o.reason,
		App:       ClassifyLoginApp(r.Header.Get("Origin"), h.Cfg.CORSOrigins),
		IP:        clientip.ClientIP(r),
		UserAgent: TrimUserAgent(r.UserAgent()),
	}
	if o.user != nil {
		ev.UserID, ev.UserName, ev.Email = o.user.ID, o.user.DisplayName, o.user.Email
	} else {
		ev.Email = EmailSnapshot(req.Email)
	}
	ev.TerminalStatus, ev.DeviceID, ev.OutletID, ev.TerminalCode = h.loginTerminal(ctx, req, o.user)
	if err := h.ev().RecordLoginEvent(ctx, ev); err != nil {
		slog.Warn("login_event_write_failed", "err", err)
	}
}

// failureAllowed applies the per-reason, per-IP and global caps to a failure row.
func (h *Handler) failureAllowed(ctx context.Context, r *http.Request, email string, o loginOutcome) bool {
	switch o.reason {
	case ReasonRateLimited:
		if o.refusals > loginRefusalRowCap {
			return false
		}
	case ReasonAccountLocked:
		if h.Cache.IncrWindow(ctx, loginLockedKeyPfx+emailDigest(email), loginFailRowWindow) > loginLockedRowCap {
			return false
		}
	}
	bucket := strconv.FormatInt(h.clock().Unix()/int64(loginFailRowWindow.Seconds()), 10)
	if h.Cache.IncrWindow(ctx, "lh:fail:"+clientip.ClientIPBucket(r)+":"+bucket, loginFailRowWindow) > loginIPFailRowCap {
		return false
	}
	return h.Cache.IncrWindow(ctx, "lh:fail:all:"+bucket, loginFailRowWindow) <= loginGlobalFailCap
}

// loginTerminal decides the terminal fields. verified only when both ids are
// UUIDs, a user is known, the pair is registered and the user covers the outlet;
// the registry lookup runs whenever both ids parse, known user or not.
func (h *Handler) loginTerminal(ctx context.Context, req loginReq, u *User) (status, device, outlet, code string) {
	if req.DeviceID == "" && req.OutletID == "" {
		return TerminalNone, "", "", ""
	}
	dev, derr := uuid.Parse(req.DeviceID)
	out, oerr := uuid.Parse(req.OutletID)
	if derr != nil || oerr != nil {
		return TerminalUnverified, "", "", ""
	}
	devID, outID := dev.String(), out.String()
	c, ok, err := h.ev().VerifyLoginTerminal(ctx, devID, outID)
	if err != nil {
		slog.Warn("login_event_terminal_failed", "err", err)
		return TerminalUnverified, "", "", ""
	}
	if !ok || u == nil || !userCoversOutlet(u, outID) {
		return TerminalUnverified, "", "", ""
	}
	return TerminalVerified, devID, outID, c
}

func userCoversOutlet(u *User, outletID string) bool {
	if u.Role == "admin" || u.AllOutlets {
		return true
	}
	for _, id := range u.OutletIDs {
		if strings.EqualFold(id, outletID) {
			return true
		}
	}
	return false
}

// purgeLoginEvents trims old login history at most once an hour per Handler. It
// runs after the response is written and flushed, on its own bounded context.
func (h *Handler) purgeLoginEvents(w http.ResponseWriter) {
	defer func() {
		if rec := recover(); rec != nil {
			slog.Error("login_event_panic", "type", fmt.Sprintf("%T", rec))
		}
	}()
	now := h.clock().Unix()
	last := h.lastPurge.Load()
	if now-last < int64(loginPurgeInterval.Seconds()) || !h.lastPurge.CompareAndSwap(last, now) {
		return
	}
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	ctx, cancel := context.WithTimeout(context.Background(), loginEventTimeout)
	defer cancel()
	if _, err := h.ev().PurgeLoginEvents(ctx, loginPurgeBatchSize); err != nil {
		slog.Warn("login_event_purge_failed", "err", err)
	}
}
