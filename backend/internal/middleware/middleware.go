package middleware

import (
	"context"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	"github.com/mandalika/pos-backend/internal/httpx"
)

// RevocationChecker reports a user's current rights version (see auth.PermVersions).
type RevocationChecker interface {
	Current(ctx context.Context, uid string) (int64, bool, error)
	Observe(uid string, pv int64)
}

type authOptions struct{ revocation RevocationChecker }

// AuthOption configures RequireAuth.
type AuthOption func(*authOptions)

// WithRevocation makes RequireAuth refuse access tokens issued before the user's
// rights last changed (or whose user is gone) with a refreshable 401.
func WithRevocation(c RevocationChecker) AuthOption {
	return func(o *authOptions) { o.revocation = c }
}

const authUnavailableRetryAfter = "2"

// msgOutletHeaderInvalid answers an admin or all-outlets manager whose X-Outlet-Id is not an
// outlet id ("all", junk): the header names the active outlet, so it must name one.
const msgOutletHeaderInvalid = "X-Outlet-Id must be an outlet id"

func RequireAuth(cfg *config.Config, opts ...AuthOption) func(http.Handler) http.Handler {
	var o authOptions
	for _, opt := range opts {
		opt(&o)
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := r.Header.Get("Authorization")
			if !strings.HasPrefix(h, "Bearer ") {
				httpx.Err(w, http.StatusUnauthorized, "missing bearer token")
				return
			}
			claims, err := auth.ParseAccess(cfg.AccessSecret, strings.TrimPrefix(h, "Bearer "))
			if err != nil {
				httpx.Err(w, http.StatusUnauthorized, "invalid or expired token")
				return
			}
			// Rights version, before the outlet check: a stale token must get a
			// refreshable 401, never the 403 below (clients do not refresh on 403).
			// Only the middleware answers 401 here, so a client that refreshes and
			// retries never resends a request a handler refused for a business reason.
			// /auth/me is not refreshed by the client: a stale token there signs out.
			if o.revocation != nil {
				cur, exists, err := o.revocation.Current(r.Context(), claims.UserID)
				if err != nil {
					slog.Warn("auth_version_unavailable", "user", claims.UserID, "err", err)
					w.Header().Set("Retry-After", authUnavailableRetryAfter)
					httpx.Err(w, http.StatusServiceUnavailable, "auth temporarily unavailable")
					return
				}
				if auth.Revoked(claims.PermVersion, cur, exists) {
					slog.Info("access_token_revoked", "user", claims.UserID, "pv", claims.PermVersion, "current", cur)
					httpx.Err(w, http.StatusUnauthorized, "token revoked")
					return
				}
				o.revocation.Observe(claims.UserID, claims.PermVersion)
			}
			ctx := context.WithValue(r.Context(), auth.CtxUserID, claims.UserID)
			ctx = context.WithValue(ctx, auth.CtxRole, claims.Role)
			// Active outlet: X-Outlet-Id header validated against token, else token outlet. An
			// admin or all-outlets manager has no default outlet: with no header the request is
			// the combined view (scope() reads every outlet; a write must name one), also for an
			// admin who has a home outlet (owner, 2026-12-04). That home only matters on the POS,
			// which always sends its terminal's outlet.
			cov := claims.Coverage()
			wide := claims.Role == "admin" || cov.All
			outlet := claims.OutletID
			if wide {
				outlet = ""
			}
			if h := r.Header.Get("X-Outlet-Id"); h != "" {
				if wide {
					// The header names the ACTIVE outlet (where reads are scoped and writes and sync
					// land), so it must be an outlet id (the contract says format uuid). Anything else,
					// "all" included, is refused here: it would otherwise reach uuid-typed queries, a
					// write's outlet or a sync envelope. The combined view sends no header (or
					// ?outletId=all). A uuid is stored in canonical spelling (lower case, hyphenated)
					// in any form uuid.Parse accepts (upper case, no hyphens, urn:uuid:, or a
					// 38-character id whose first and last byte it ignores, e.g. braces), so text
					// comparisons, receipt scopes and cache keys agree.
					u, err := uuid.Parse(h)
					if err != nil {
						httpx.Err(w, http.StatusBadRequest, msgOutletHeaderInvalid)
						return
					}
					outlet = u.String()
				} else if canon, ok := canonicalCovered(cov, h); ok {
					outlet = canon // the stored coverage entry, not the header's spelling
				} else {
					httpx.Err(w, http.StatusForbidden, "outlet not permitted")
					return
				}
			}
			// A restricted manager may only name a covered outlet. "all" is ignored (scope keeps
			// using the active outlet for non-admins, so nothing widens); an uncovered valid id is
			// refused. A malformed id is not an outlet at all: it passes so the handler's own
			// validation answers 400 (scope() honours only a covered id, so it cannot widen).
			if claims.Role == "manager" && !cov.All {
				if q := r.URL.Query().Get("outletId"); q != "" && q != "all" && isUUID(q) && !cov.Covers(q) {
					httpx.Err(w, http.StatusForbidden, "outlet not permitted")
					return
				}
			}
			ctx = context.WithValue(ctx, auth.CtxCoverage, cov)
			ctx = context.WithValue(ctx, auth.CtxOutletID, outlet)
			ctx = context.WithValue(ctx, auth.CtxPerms, claims.Permissions)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// canonicalCovered returns the coverage entry matching id (case-insensitive).
func canonicalCovered(cov coverage.Coverage, id string) (string, bool) {
	for _, have := range cov.OutletIDs {
		if strings.EqualFold(have, id) {
			return have, true
		}
	}
	return "", false
}

func RequireRole(roles ...string) func(http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, r := range roles {
		allowed[r] = true
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			role, _ := r.Context().Value(auth.CtxRole).(string)
			if !allowed[role] {
				httpx.Err(w, http.StatusForbidden, "insufficient role")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func RequirePermission(perm string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if auth.HasPermission(r.Context(), perm) {
				next.ServeHTTP(w, r)
				return
			}
			httpx.Err(w, http.StatusForbidden, "missing permission: "+perm)
		})
	}
}

// RequireCatalogueWide limits a route to callers who may change the shared catalogue: admin, or a
// manager set to "Semua Outlet". A manager covering only some outlets is refused (auth.CatalogueWide).
func RequireCatalogueWide() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if auth.CatalogueWide(r.Context()) {
				next.ServeHTTP(w, r)
				return
			}
			httpx.Err(w, http.StatusForbidden, "Hanya admin atau Manajer Semua Outlet yang dapat mengubah katalog.")
		})
	}
}

// RequireRecipesEnabled returns 404 when the Recipe/Formula module is
// turned off in app_settings. We return 404 (not 403) so deployments
// without the module look like the routes don't exist.
func RequireRecipesEnabled(rd interface {
	RecipesEnabled(ctx context.Context) (bool, error)
}) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			on, err := rd.RecipesEnabled(r.Context())
			if err != nil {
				httpx.Err(w, http.StatusInternalServerError, "settings read failed")
				return
			}
			if !on {
				httpx.Err(w, http.StatusNotFound, "not found")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func isUUID(s string) bool {
	_, err := uuid.Parse(s)
	return err == nil
}
