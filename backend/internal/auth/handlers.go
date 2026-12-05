package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/cache"
	"github.com/mandalika/pos-backend/internal/clientip"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/httpx"
)

// authBackend is the Postgres surface the handlers need (faked in tests).
type authBackend interface {
	Authenticate(ctx context.Context, email, password string) (*User, string, error)
	ByID(ctx context.Context, id string) (*User, error)
	IssueSession(ctx context.Context, u *User, verifiedHash string, s Session) error
	RotateSession(ctx context.Context, in RotateInput) (*RotateResult, error)
	RevokeFamily(ctx context.Context, in RevokeInput) ([]string, error)
}

type Handler struct {
	Cfg   *config.Config
	Store *Store
	Cache *cache.Cache

	// backend overrides Store for sessions/credentials (tests); nil uses Store.
	backend authBackend
	// reset overrides Store for admin password reset (tests); nil uses Store.
	reset resetStore
	// now overrides time.Now for the reset marker and session times (tests).
	now func() time.Time
	// events overrides Store for the login history (tests); see ev().
	events loginEventSink
}

func NewHandler(cfg *config.Config, store *Store, c *cache.Cache) *Handler {
	return &Handler{Cfg: cfg, Store: store, Cache: c}
}

func (h *Handler) be() authBackend {
	if h.backend != nil {
		return h.backend
	}
	return h.Store
}

type loginReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	// DeviceID and OutletID are sent by the POS only; they feed the login history
	// and never change the response.
	DeviceID string `json:"deviceId,omitempty"`
	OutletID string `json:"outletId,omitempty"`
	// AppVersion and NativeVersionCode are sent by the POS only. They stay raw so a
	// wrong type (a number, "14", 1.5) is read as unknown instead of failing the
	// strict decode and refusing the sign-in.
	AppVersion        json.RawMessage `json:"appVersion,omitempty"`
	NativeVersionCode json.RawMessage `json:"nativeVersionCode,omitempty"`
}

type authResp struct {
	Access  string `json:"access"`
	Refresh string `json:"refresh"`
	User    *User  `json:"user"`
}

// newSession builds a session whose iat/exp are second-truncated so the row and
// the signed JWT carry identical values.
func (h *Handler) newSession() Session {
	iat := h.clock().Truncate(time.Second)
	return Session{JTI: uuid.NewString(), IssuedAt: iat, ExpiresAt: iat.Add(h.Cfg.RefreshTTL)}
}

// respond signs the token pair for a session that is already durable.
func (h *Handler) respond(u *User, s Session) (*authResp, error) {
	access, err := IssueAccessCov(h.Cfg.AccessSecret, h.Cfg.AccessTTL, u.ID, u.Role, u.OutletID, u.Permissions, u.PermVersion, u.Coverage())
	if err != nil {
		return nil, err
	}
	refresh, err := SignRefresh(h.Cfg.RefreshSecret, u.ID, s.JTI, s.IssuedAt, s.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return &authResp{Access: access, Refresh: refresh, User: u}, nil
}

// mirrorSession writes the legacy Redis key (rollback compatibility, D5): best
// effort, after the Postgres commit, never read on the normal path. TTL is the
// token's remaining life.
//
// Every miss is logged as `refresh_mirror_failed` (user id and err only, no token
// values): the RUNBOOK rollback check greps for it, because a rollback to the
// previous revision trusts these keys.
func (h *Handler) mirrorSession(ctx context.Context, uid string, s Session, oldJTI string) {
	if ttl := time.Until(s.ExpiresAt); ttl > 0 {
		if err := h.Cache.SetE(ctx, "refresh:"+s.JTI, uid, ttl); err != nil {
			slog.Warn("refresh_mirror_failed", "op", "set", "user", uid, "err", err)
		}
	}
	if oldJTI != "" {
		if err := h.Cache.DelE(ctx, "refresh:"+oldJTI); err != nil {
			slog.Warn("refresh_mirror_failed", "op", "del", "user", uid, "err", err)
		}
	}
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// emailDigest is a truncated sha256 of the normalized email. Limiter keys (Redis
// and the in-memory fallback) use it so the raw email is never stored or logged,
// and the key length stays bounded whatever the client sends.
func emailDigest(email string) string {
	sum := sha256.Sum256([]byte(normalizeEmail(email)))
	return hex.EncodeToString(sum[:16])
}

// loginRateKey scopes login attempts to client-IP bucket + normalized email.
func loginRateKey(ipBucket, email string) string {
	return ipBucket + ":" + emailDigest(email)
}

// loginRateWindow is the window of the per-IP+email attempt limit (10 attempts).
// Retry-After on that 429 is the full window: the counter's remaining TTL is not
// readable through the cache API, so the upper bound is the honest value.
const loginRateWindow = 5 * time.Minute

// refreshRetryAfterSeconds is the Retry-After on the refresh 503 (a brief store blip).
const refreshRetryAfterSeconds = 2

// loginRateLimit is the attempts allowed per loginRateWindow per IP+email.
const loginRateLimit = 10

// loginRateCount counts this attempt against the per-IP+email limit. limited is
// true over the limit; refusals is how many attempts over it this one is (1 for
// the first refused attempt), 0 when not limited.
func (h *Handler) loginRateCount(ctx context.Context, key string) (limited bool, refusals int64) {
	n := h.Cache.Incr(ctx, "rl:login:"+key, loginRateWindow)
	if n > loginRateLimit {
		return true, n - loginRateLimit
	}
	return false, 0
}

// Per-account cap on FAILED logins, regardless of client IP, so rotating
// addresses (e.g. across an IPv6 /48) can't brute-force one account. Kept
// generous because an attacker can also use it to lock an account out.
const (
	loginEmailFailLimit  = 30
	loginEmailFailWindow = 15 * time.Minute
)

func loginEmailKey(email string) string {
	return "rl:login:email:" + emailDigest(email)
}

// emailCapReached reports whether a failure count has hit the per-account cap.
func emailCapReached(n int64) bool { return n >= loginEmailFailLimit }

// Body caps. Login: 8 KiB, answered 413. Refresh and logout: 16 KiB (the client
// sends a few hundred bytes), answered 400 -- NEVER 413 there, because the client
// treats any non-5xx/429 non-OK refresh status as "rejected" and logs the tablet
// out, and 400 is already in the refresh status contract.
const (
	maxLoginBody   = 8 << 10
	maxRefreshBody = 16 << 10
)

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req loginReq
	r.Body = http.MaxBytesReader(w, r.Body, maxLoginBody)
	if err := httpx.Decode(r, &req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			httpx.Err(w, http.StatusRequestEntityTooLarge, "request too large")
			return
		}
		httpx.Err(w, http.StatusBadRequest, "invalid body")
		return
	}
	ctx := r.Context()
	if limited, refusals := h.loginRateCount(ctx, loginRateKey(clientip.ClientIPBucket(r), req.Email)); limited {
		h.recordLogin(r, req, loginOutcome{reason: ReasonRateLimited, refusals: refusals})
		w.Header().Set("Retry-After", strconv.Itoa(int(loginRateWindow.Seconds())))
		httpx.Err(w, http.StatusTooManyRequests, "too many attempts, try later")
		return
	}
	emailKey := loginEmailKey(req.Email)
	if emailCapReached(h.Cache.Count(ctx, emailKey)) {
		h.recordLogin(r, req, loginOutcome{reason: ReasonAccountLocked})
		w.Header().Set("Retry-After", strconv.Itoa(int(loginEmailFailWindow.Seconds())))
		httpx.Err(w, http.StatusTooManyRequests, "too many attempts, try later")
		return
	}
	u, hash, err := h.be().Authenticate(ctx, normalizeEmail(req.Email), req.Password)
	if errors.Is(err, ErrNotFound) {
		h.Cache.Incr(ctx, emailKey, loginEmailFailWindow)
		o := loginOutcome{reason: ReasonUnknownEmail}
		if errors.Is(err, ErrWrongPassword) && u != nil {
			o = loginOutcome{reason: ReasonWrongPassword, user: u}
		}
		h.recordLogin(r, req, o)
		httpx.Err(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	if err != nil {
		slog.Error("login_lookup_failed", "err", err)
		h.recordLogin(r, req, loginOutcome{reason: ReasonServerError})
		httpx.Err(w, http.StatusInternalServerError, "login failed")
		return
	}
	// Durable first: tokens are signed only after the session row committed.
	sess := h.newSession()
	if err := h.be().IssueSession(ctx, u, hash, sess); err != nil {
		if errors.Is(err, ErrCredentialsChanged) || errors.Is(err, ErrNotFound) {
			// A concurrent admin reset replaced the password we just verified.
			o := loginOutcome{reason: ReasonPasswordChanged, user: u}
			if !errors.Is(err, ErrCredentialsChanged) {
				// The account vanished between the lookup and the insert.
				o = loginOutcome{reason: ReasonUnknownEmail}
			}
			h.recordLogin(r, req, o)
			httpx.Err(w, http.StatusUnauthorized, "invalid email or password")
			return
		}
		slog.Error("session_issue_failed", "err", err, "user", u.ID)
		h.recordLogin(r, req, loginOutcome{reason: ReasonServerError, user: u})
		httpx.Err(w, http.StatusInternalServerError, "token issue failed")
		return
	}
	resp, err := h.respond(u, sess)
	if err != nil {
		h.recordLogin(r, req, loginOutcome{reason: ReasonServerError, user: u})
		httpx.Err(w, http.StatusInternalServerError, "token issue failed")
		return
	}
	h.mirrorSession(ctx, u.ID, sess, "")
	h.recordLogin(r, req, loginOutcome{success: true, user: u})
	httpx.JSON(w, http.StatusOK, resp)
}

type refreshReq struct {
	Refresh string `json:"refresh"`
}

// Refresh answers only 200, 401 (a definitive no), 429 (limiter), or 5xx (no
// verdict; the client keeps the session) -- plus 400 for a malformed body the
// client never sends. The client logs the tablet out on 401 alone (A05); any other
// non-OK status is no verdict and keeps the session.
func (h *Handler) Refresh(w http.ResponseWriter, r *http.Request) {
	var req refreshReq
	r.Body = http.MaxBytesReader(w, r.Body, maxRefreshBody)
	if err := httpx.Decode(r, &req); err != nil {
		httpx.Err(w, http.StatusBadRequest, "invalid body")
		return
	}
	rc, err := ParseRefresh(h.Cfg.RefreshSecret, req.Refresh)
	if err != nil {
		httpx.Err(w, http.StatusUnauthorized, "invalid refresh token")
		return
	}
	ctx := r.Context()
	res, err := h.be().RotateSession(ctx, RotateInput{Claims: rc, New: h.newSession(), Adopt: h.adoptLegacy})
	switch {
	case errors.Is(err, ErrRefreshRejected):
		httpx.Err(w, http.StatusUnauthorized, "refresh token expired or revoked")
		return
	case errors.Is(err, ErrNotFound):
		httpx.Err(w, http.StatusUnauthorized, "user not found")
		return
	case err != nil:
		slog.Error("refresh_unavailable", "err", err, "user", rc.UserID)
		w.Header().Set("Retry-After", strconv.Itoa(refreshRetryAfterSeconds))
		httpx.Err(w, http.StatusServiceUnavailable, "auth temporarily unavailable")
		return
	}
	resp, err := h.respond(res.User, res.Session)
	if err != nil {
		httpx.Err(w, http.StatusInternalServerError, "token issue failed")
		return
	}
	h.mirrorSession(ctx, res.User.ID, res.Session, rc.ID)
	httpx.JSON(w, http.StatusOK, resp)
}

// Logout ends the whole session of the presented token (owner decision
// 2026-10-16: any token of the family counts, however stale). Always 200 for a
// well-formed body; an oversized body is 400.
func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	var req refreshReq
	r.Body = http.MaxBytesReader(w, r.Body, maxRefreshBody)
	err := httpx.Decode(r, &req)
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		httpx.Err(w, http.StatusBadRequest, "invalid body")
		return
	}
	if err == nil && req.Refresh != "" {
		if rc, err := ParseRefresh(h.Cfg.RefreshSecret, req.Refresh); err == nil {
			ctx := r.Context()
			revoked, err := h.be().RevokeFamily(ctx, RevokeInput{Claims: rc, Legacy: h.adoptLegacy})
			if err != nil {
				slog.Error("logout_revoke_failed", "err", err, "user", rc.UserID)
			}
			keys := []string{"refresh:" + rc.ID}
			for _, j := range revoked {
				keys = append(keys, "refresh:"+j)
			}
			if err := h.Cache.DelE(ctx, keys...); err != nil {
				slog.Warn("refresh_mirror_failed", "op", "del", "user", rc.UserID, "err", err)
			}
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	uid, _ := r.Context().Value(CtxUserID).(string)
	if uid == "" {
		httpx.Err(w, http.StatusUnauthorized, "unauthenticated")
		return
	}
	u, err := h.be().ByID(r.Context(), uid)
	if err != nil {
		httpx.Err(w, http.StatusNotFound, "user not found")
		return
	}
	httpx.JSON(w, http.StatusOK, u)
}

// adoptLegacy is the D4 migration source: a refresh token with NO row whose
// Redis key still exists is adopted, unless a Redis reset marker kills it.
// Redis unreachable or disabled means no verdict (503), never a logout.
func (h *Handler) adoptLegacy(ctx context.Context, rc *RefreshClaims) (bool, error) {
	v, found, err := h.Cache.GetE(ctx, "refresh:"+rc.ID)
	if err != nil {
		return false, fmt.Errorf("%w: %v", ErrAdoptionUnavailable, err)
	}
	if !found || v != rc.UserID {
		return false, nil
	}
	marker, hasMarker, err := h.Cache.GetE(ctx, refreshRevokedKey(rc.UserID))
	if err != nil {
		return false, fmt.Errorf("%w: %v", ErrAdoptionUnavailable, err)
	}
	if refreshRevoked(rc.IssuedAt, marker, hasMarker) {
		return false, nil
	}
	return true, nil
}

// refreshRevoked reports whether a legacy token with the given iat is killed by
// the Redis reset marker (unix seconds): iat <= marker. A marker that exists but
// cannot be parsed, or a token without iat, is treated as revoked (fail closed).
func refreshRevoked(iat *jwt.NumericDate, marker string, hasMarker bool) bool {
	if !hasMarker {
		return false
	}
	before, err := strconv.ParseInt(marker, 10, 64)
	if err != nil || iat == nil {
		return true
	}
	return iat.Unix() <= before
}
