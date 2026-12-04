package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/coverage"
)

// outletCall sends one request through RequireAuth and returns the status and the
// active outlet the next handler saw.
func outletCall(t *testing.T, role, home string, cov coverage.Coverage, hdr, query string) (int, string) {
	t.Helper()
	tok, err := auth.IssueAccessCov(revCfg().AccessSecret, time.Minute, "u1", role, home, nil, 0, cov)
	if err != nil {
		t.Fatal(err)
	}
	target := "/x"
	if query != "" {
		target += "?" + query
	}
	req := httptest.NewRequest(http.MethodGet, target, nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	if hdr != "" {
		req.Header.Set("X-Outlet-Id", hdr)
	}
	rec := httptest.NewRecorder()
	var seen string
	RequireAuth(revCfg())(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen, _ = r.Context().Value(auth.CtxOutletID).(string)
		w.WriteHeader(200)
	})).ServeHTTP(rec, req)
	if rec.Code == http.StatusForbidden && errBody(t, rec) != "outlet not permitted" {
		t.Fatalf("403 body = %q", errBody(t, rec))
	}
	return rec.Code, seen
}

func TestOutletActiveOutlet(t *testing.T) {
	const uncovered = "c3333333-3333-3333-3333-333333333333"
	// An admin / all-outlets manager header must be an outlet id (a uuid); see
	// TestOutletHeaderRefusesNonUUIDForWideRoles for the refusal of anything else.
	const anyOutlet = "d4444444-4444-4444-4444-444444444444"
	ab := coverage.Coverage{OutletIDs: []string{"A", "B"}}
	onlyA := coverage.Coverage{OutletIDs: []string{"A"}}
	all := coverage.Coverage{All: true}
	cases := []struct {
		name       string
		role, home string
		cov        coverage.Coverage
		hdr, query string
		code       int
		wantOutlet string
	}{
		{"cashier no header", "cashier", "A", onlyA, "", "", 200, "A"},
		{"cashier own header", "cashier", "A", onlyA, "A", "", 200, "A"},
		{"cashier other header", "cashier", "A", onlyA, "B", "", 403, ""},
		{"manager no header", "manager", "A", ab, "", "", 200, "A"},
		{"manager covered header", "manager", "A", ab, "B", "", 200, "B"},
		{"manager uncovered header", "manager", "A", ab, "C", "", 403, ""},
		{"manager query all ignored", "manager", "A", ab, "", "outletId=all", 200, "A"},
		{"single manager header other", "manager", "A", onlyA, "B", "", 403, ""},
		{"single manager query all ignored", "manager", "A", onlyA, "", "outletId=all", 200, "A"},
		{"single manager query other", "manager", "A", onlyA, "", "outletId=B", 200, "A"},
		{"single manager query uncovered uuid", "manager", "A", onlyA, "", "outletId=" + uncovered, 403, ""},
		{"single manager query malformed passes", "manager", "A", onlyA, "", "outletId=zzz", 200, "A"},
		{"cashier query ignored", "cashier", "A", onlyA, "", "outletId=B", 200, "A"},
		{"admin query all", "admin", "", coverage.Coverage{}, "", "outletId=all", 200, ""},
		{"manager query uncovered", "manager", "A", ab, "", "outletId=" + uncovered, 403, ""},
		{"manager query malformed passes", "manager", "A", ab, "", "outletId=zzz", 200, "A"},
		{"manager query covered", "manager", "A", ab, "", "outletId=B", 200, "A"},
		{"manager all header", "manager", "", all, anyOutlet, "", 200, anyOutlet},
		{"manager all no header", "manager", "", all, "", "", 200, ""},
		{"manager all query all", "manager", "", all, "", "outletId=all", 200, ""},
		{"legacy manager header", "manager", "", coverage.Coverage{}, "C", "", 403, ""},
		{"admin header", "admin", "", coverage.Coverage{}, anyOutlet, "", 200, anyOutlet},
		{"admin no home no header", "admin", "", coverage.Coverage{}, "", "", 200, ""},
		// An admin's home outlet never becomes the active outlet: with no header the request is
		// the combined view (owner, 2026-12-04), as for an admin without a home.
		{"admin with home no header", "admin", "A", coverage.Coverage{}, "", "", 200, ""},
		{"admin with home query all", "admin", "A", coverage.Coverage{}, "", "outletId=all", 200, ""},
		{"admin with home query named", "admin", "A", coverage.Coverage{}, "", "outletId=" + anyOutlet, 200, ""},
		{"admin with home header", "admin", "A", coverage.Coverage{}, anyOutlet, "", 200, anyOutlet},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, outlet := outletCall(t, c.role, c.home, c.cov, c.hdr, c.query)
			if code != c.code {
				t.Fatalf("status = %d, want %d", code, c.code)
			}
			if code == 200 && outlet != c.wantOutlet {
				t.Fatalf("outlet = %q, want %q", outlet, c.wantOutlet)
			}
		})
	}
}

func TestOutletHeaderIsCanonicalised(t *testing.T) {
	const a = "a1111111-1111-1111-1111-111111111111"
	const b = "b2222222-2222-2222-2222-222222222222"
	up := func(s string) string { return strings.ToUpper(s) }
	cases := []struct {
		name       string
		role, home string
		cov        coverage.Coverage
		hdr, want  string
	}{
		{"cashier upper-case home", "cashier", a, coverage.Coverage{OutletIDs: []string{a}}, up(a), a},
		{"manager upper-case covered", "manager", a, coverage.Coverage{OutletIDs: []string{a, b}}, up(b), b},
		{"admin upper-case uuid lowered", "admin", "", coverage.Coverage{}, up(b), b},
		{"all manager upper-case uuid lowered", "manager", "", coverage.Coverage{All: true}, up(b), b},
	}
	// An admin or all-outlets manager may name any outlet, so every spelling uuid.Parse accepts is
	// stored canonical (lower case, hyphenated, no braces or urn prefix).
	for _, who := range []struct {
		role string
		cov  coverage.Coverage
	}{{"admin", coverage.Coverage{}}, {"manager", coverage.Coverage{All: true}}} {
		for name, hdr := range map[string]string{
			"braces": "{" + b + "}", "upper braces": "{" + up(b) + "}", "no hyphens": strings.ReplaceAll(b, "-", ""),
			"upper no hyphens": up(strings.ReplaceAll(b, "-", "")), "urn": "urn:uuid:" + b,
			// uuid.Parse ignores the first and last byte of a 38-character id, braces or not.
			"parentheses": "(" + b + ")",
		} {
			cases = append(cases, struct {
				name       string
				role, home string
				cov        coverage.Coverage
				hdr, want  string
			}{who.role + " " + name, who.role, "", who.cov, hdr, b})
		}
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, outlet := outletCall(t, c.role, c.home, c.cov, c.hdr, "")
			if code != 200 || outlet != c.want {
				t.Fatalf("got %d %q, want 200 %q", code, outlet, c.want)
			}
		})
	}
}

// A restricted user names only an outlet of their stored coverage (case-insensitive); any other
// spelling of it is still refused, never widened.
func TestOutletHeaderRestrictedOddSpellingRefused(t *testing.T) {
	const a = "a1111111-1111-1111-1111-111111111111"
	const b = "b2222222-2222-2222-2222-222222222222"
	cashier := coverage.Coverage{OutletIDs: []string{a}}
	manager := coverage.Coverage{OutletIDs: []string{a, b}}
	for _, hdr := range []string{"{" + b + "}", strings.ReplaceAll(b, "-", ""), "urn:uuid:" + b} {
		if code, _ := outletCall(t, "manager", a, manager, hdr, ""); code != http.StatusForbidden {
			t.Errorf("manager %q: status %d, want 403", hdr, code)
		}
	}
	if code, _ := outletCall(t, "cashier", a, cashier, "{"+a+"}", ""); code != http.StatusForbidden {
		t.Errorf("cashier braces: status %d, want 403", code)
	}
}

func TestIssueAccessCovClaimsByRole(t *testing.T) {
	secret := revCfg().AccessSecret
	parse := func(role, home string, cov coverage.Coverage) *auth.Claims {
		tok, err := auth.IssueAccessCov(secret, time.Minute, "u1", role, home, nil, 0, cov)
		if err != nil {
			t.Fatal(err)
		}
		c, err := auth.ParseAccess(secret, tok)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	if c := parse("admin", "", coverage.Coverage{All: true}); c.AllOutlets || len(c.OutletIDs) != 0 {
		t.Fatal("admin must not carry coverage claims")
	}
	if c := parse("cashier", "A", coverage.Coverage{OutletIDs: []string{"A", "B"}}); len(c.OutletIDs) != 0 {
		t.Fatal("cashier must not carry ocv")
	}
	if c := parse("manager", "A", coverage.Coverage{OutletIDs: []string{"A"}}); len(c.OutletIDs) != 0 {
		t.Fatal("single-outlet manager must not carry ocv")
	}
	if c := parse("manager", "A", coverage.Coverage{OutletIDs: []string{"A", "B"}}); len(c.OutletIDs) != 2 {
		t.Fatal("two-outlet manager must carry ocv")
	}
	if c := parse("manager", "", coverage.Coverage{All: true}); !c.AllOutlets || !c.Coverage().All {
		t.Fatal("all-outlets manager must carry oall")
	}
}

// An admin or all-outlets manager may name any outlet, but the header must name one. A value
// that is not a uuid ("all", junk) is refused at the door (400) so it never becomes the active
// outlet of a read scope, a write or a sync envelope. "Semua outlet" sends no header at all.
func TestOutletHeaderRefusesNonUUIDForWideRoles(t *testing.T) {
	for _, who := range []struct {
		role string
		cov  coverage.Coverage
	}{{"admin", coverage.Coverage{}}, {"manager", coverage.Coverage{All: true}}} {
		for _, hdr := range []string{"all", "ALL", "Garbage", " ", "a1111111-1111-1111-1111"} {
			t.Run(who.role+" "+hdr, func(t *testing.T) {
				tok, err := auth.IssueAccessCov(revCfg().AccessSecret, time.Minute, "u1", who.role, "", nil, 0, who.cov)
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest(http.MethodGet, "/x", nil)
				req.Header.Set("Authorization", "Bearer "+tok)
				req.Header.Set("X-Outlet-Id", hdr)
				rec := httptest.NewRecorder()
				reached := false
				RequireAuth(revCfg())(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					reached = true
					w.WriteHeader(200)
				})).ServeHTTP(rec, req)
				if rec.Code != http.StatusBadRequest || reached || errBody(t, rec) != "X-Outlet-Id must be an outlet id" {
					t.Fatalf("header %q: got %d reached=%v body %q, want 400 before the handler", hdr, rec.Code, reached, errBody(t, rec))
				}
			})
		}
	}
}
