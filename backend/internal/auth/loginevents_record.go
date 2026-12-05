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
	"github.com/mandalika/pos-backend/internal/ota"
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
	loginEventTimeout  = 2 * time.Second
	loginFailRowWindow = 15 * time.Minute
	loginRefusalRowCap = 5   // rate_limited rows per IP+email key and window
	loginLockedRowCap  = 5   // account_locked rows per email per window
	loginIPFailRowCap  = 30  // failure rows per IP bucket per window
	loginGlobalFailCap = 500 // failure rows across all IPs per window
	loginLockedKeyPfx  = "lh:locked:"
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
	if ev.App == AppPOS {
		rv := ota.ReportedFromJSON(req.AppVersion, req.NativeVersionCode)
		ev.AppVersion, ev.NativeVersionCode = rv.AppVersion, rv.NativeVersionCode
	}
	ev.TerminalStatus, ev.DeviceID, ev.OutletID, ev.TerminalCode = h.loginTerminal(ctx, req, o.user)
	// The terminal lookup above runs for capped rows too, so capping adds no
	// timing difference between known and unknown accounts.
	if !o.success && o.user == nil && !h.failureAllowed(ctx, r, req.Email, o) {
		return
	}
	if err := h.ev().RecordLoginEvent(ctx, ev); err != nil {
		slog.Warn("login_event_write_failed", "err", err)
	}
}

// failureAllowed applies the per-reason, per-IP and global caps to a failure row
// that matched no account. (Rows with a matched account are never capped: the
// per-account lock bounds them.) Each cap logs once per key and window, when its
// counter first exceeds the cap.
func (h *Handler) failureAllowed(ctx context.Context, r *http.Request, email string, o loginOutcome) bool {
	bucket := strconv.FormatInt(h.clock().Unix()/int64(loginFailRowWindow.Seconds()), 10)
	switch o.reason {
	case ReasonRateLimited:
		if o.refusals > loginRefusalRowCap {
			if o.refusals == loginRefusalRowCap+1 {
				warnCapped(o.reason, "key")
			}
			return false
		}
	case ReasonAccountLocked:
		if !h.underCap(ctx, loginLockedKeyPfx+emailDigest(email)+":"+bucket, loginLockedRowCap, o.reason, "account") {
			return false
		}
	}
	if !h.underCap(ctx, "lh:fail:"+clientip.ClientIPBucket(r)+":"+bucket, loginIPFailRowCap, o.reason, "ip") {
		return false
	}
	return h.underCap(ctx, "lh:fail:all:"+bucket, loginGlobalFailCap, o.reason, "global")
}

func (h *Handler) underCap(ctx context.Context, key string, limit int64, reason LoginReason, name string) bool {
	n := h.Cache.IncrWindow(ctx, key, loginFailRowWindow)
	if n <= limit {
		return true
	}
	if n == limit+1 {
		warnCapped(reason, name)
	}
	return false
}

func warnCapped(reason LoginReason, name string) {
	slog.Warn("login_event_capped", "reason", string(reason), "cap", name)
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
