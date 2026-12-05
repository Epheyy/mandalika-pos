package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/rules"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// Riwayat Login (login history). Opt-in fresh synthetic cluster (port 26491). Later tasks add routes
// and subtests here.
func TestLoginHistoryPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "LH", 26491)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("exec %q: %v", sql, err)
		}
	}
	mustFail := func(what, sql string, args ...any) {
		t.Helper()
		_, err := pool.Exec(ctx, sql, args...)
		if err == nil {
			t.Fatalf("%s: expected a check violation, got success", what)
		}
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("%s: expected SQLSTATE 23514, got %v", what, err)
		}
	}
	count := func(sql string, args ...any) (n int) {
		t.Helper()
		if err := pool.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatalf("%v: %s", err, sql)
		}
		return n
	}

	// clean gives a subtest an empty login_events table so counts are exact.
	clean := func() {
		t.Helper()
		exec(`DELETE FROM login_events`)
	}

	t.Run("schema", func(t *testing.T) {
		if n := count(`SELECT login_history_days FROM app_settings WHERE id=1`); n != 180 {
			t.Fatalf("login_history_days default = %d, want 180", n)
		}
		for _, d := range []int{29, 731} {
			mustFail("days out of range", `UPDATE app_settings SET login_history_days=$1 WHERE id=1`, d)
		}
		for _, d := range []int{30, 730, 180} {
			exec(`UPDATE app_settings SET login_history_days=$1 WHERE id=1`, d)
		}

		const ins = `INSERT INTO login_events(result, reason, app, terminal_status) VALUES($1,$2,$3,$4)`
		exec(ins, "success", nil, "pos", "none")
		exec(ins, "failure", "wrong_password", "backoffice", "none")
		mustFail("success with reason", ins, "success", "wrong_password", "pos", "none")
		mustFail("failure without reason", ins, "failure", nil, "pos", "none")
		mustFail("unknown reason", ins, "failure", "nope", "pos", "none")
		mustFail("unknown app", ins, "success", nil, "desktop", "none")
		mustFail("unknown terminal_status", ins, "success", nil, "pos", "maybe")
		mustFail("terminal data without verified status",
			`INSERT INTO login_events(result, app, terminal_status, terminal_code) VALUES('success','pos','unverified','T1')`)
		exec(`INSERT INTO login_events(result, app, terminal_status, outlet_id, device_id, terminal_code)
		      VALUES('success','pos','verified',gen_random_uuid(),gen_random_uuid(),'T1')`)
		mustFail("user_agent too long",
			`INSERT INTO login_events(result, app, user_agent) VALUES('success','pos',$1)`, strings.Repeat("a", 257))
	})

	t.Run("tablet_version_checks", func(t *testing.T) {
		const (
			oidV = "00000000-0000-4000-8e00-0000000000f1"
			didV = "00000000-0000-4000-8e00-0000000000f2"
		)
		exec(`INSERT INTO outlets(id,name) VALUES($1,'LH version outlet')`, oidV)
		exec(`INSERT INTO pos_devices(device_id,outlet_id,code) VALUES($1,$2,'ZV')`, didV, oidV)
		const upd = `UPDATE pos_devices SET app_version=$1, native_version_code=$2 WHERE device_id=$3`
		mustFail("device app_version 33 chars", upd, strings.Repeat("1", 33), 1, didV)
		mustFail("device native_version_code 0", upd, "2.29.0", 0, didV)
		exec(upd, strings.Repeat("1", 32), 2147483647, didV)
		const ins = `INSERT INTO login_events(result, app, app_version, native_version_code) VALUES('success','pos',$1,$2)`
		mustFail("event app_version 33 chars", ins, strings.Repeat("1", 33), 1)
		mustFail("event native_version_code -1", ins, "2.29.0", -1)
		exec(ins, strings.Repeat("1", 32), 2147483647)
	})

	t.Run("grants", func(t *testing.T) {
		const (
			uMgr  = "00000000-0000-4000-8e00-000000000001"
			uCash = "00000000-0000-4000-8e00-000000000002"
			roleM = "00000000-0000-4000-8e00-0000000000a1"
			roleK = "00000000-0000-4000-8e00-0000000000a2"
		)
		exec(`INSERT INTO users(id,email,password_hash,display_name,role) VALUES
		      ($1,'lh-mgr@example.test','x','LH manager','manager'),($2,'lh-cash@example.test','x','LH cashier','cashier')`, uMgr, uCash)
		exec(`INSERT INTO custom_roles(id,name) VALUES($1,'Manajer Toko'),($2,'Kasir Toko')`, roleM, roleK)

		block := migrationDataBlock(t, "../db/migrations/0111_login_events.sql")
		exec(block)
		exec(block) // re-runnable

		const perm = "view_login_history"
		if n := count(`SELECT count(*) FROM user_permissions WHERE user_id=$1 AND permission=$2`, uMgr, perm); n != 1 {
			t.Fatalf("manager grant rows = %d, want 1", n)
		}
		if n := count(`SELECT count(*) FROM user_permissions WHERE user_id=$1 AND permission=$2`, uCash, perm); n != 0 {
			t.Fatalf("cashier grant rows = %d, want 0", n)
		}
		if n := count(`SELECT count(*) FROM custom_role_permissions WHERE role_id=$1 AND permission=$2`, roleM, perm); n != 1 {
			t.Fatalf("Manajer Toko grant rows = %d, want 1", n)
		}
		if n := count(`SELECT count(*) FROM custom_role_permissions WHERE role_id=$1 AND permission=$2`, roleK, perm); n != 0 {
			t.Fatalf("Kasir Toko grant rows = %d, want 0", n)
		}
	})

	store := &auth.Store{Pool: pool}

	t.Run("authenticate_distinguishes", func(t *testing.T) {
		hash, err := rules.HashPassword("benar-123")
		if err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO users(id,email,password_hash,display_name,role)
		      VALUES('00000000-0000-4000-8e00-0000000000c1','lh-auth@example.test',$1,'LH auth','cashier')`, hash)

		u, h, err := store.Authenticate(ctx, "nobody@example.test", "x")
		if u != nil || h != "" || !errors.Is(err, auth.ErrNotFound) || errors.Is(err, auth.ErrWrongPassword) {
			t.Fatalf("unknown email: u=%v h=%q err=%v", u, h, err)
		}
		u, h, err = store.Authenticate(ctx, "lh-auth@example.test", "salah")
		if !errors.Is(err, auth.ErrNotFound) || !errors.Is(err, auth.ErrWrongPassword) {
			t.Fatalf("wrong password: err=%v", err)
		}
		if u == nil || u.ID != "00000000-0000-4000-8e00-0000000000c1" || h != "" {
			t.Fatalf("wrong password: u=%v h=%q", u, h)
		}
		u, h, err = store.Authenticate(ctx, "lh-auth@example.test", "benar-123")
		if err != nil || u == nil || h == "" {
			t.Fatalf("right password: u=%v h=%q err=%v", u, h, err)
		}
	})

	t.Run("record_round_trip", func(t *testing.T) {
		clean()
		const (
			uid = "00000000-0000-4000-8e00-0000000000c1"
			oid = "00000000-0000-4000-8e00-0000000000d1"
			did = "00000000-0000-4000-8e00-0000000000e1"
		)
		exec(`INSERT INTO outlets(id,name) VALUES($1,'LH outlet')`, oid)
		type row struct {
			result, reason, userID, userName, email, app, ip, ua, outlet, device, code, status string
		}
		read := func() row {
			t.Helper()
			var r row
			err := pool.QueryRow(ctx, `SELECT result, coalesce(reason,'-'), coalesce(user_id::text,''), user_name, email, app, ip, user_agent,
			  coalesce(outlet_id::text,''), coalesce(device_id::text,''), coalesce(terminal_code,''), terminal_status
			  FROM login_events ORDER BY occurred_at DESC, id LIMIT 1`).
				Scan(&r.result, &r.reason, &r.userID, &r.userName, &r.email, &r.app, &r.ip, &r.ua, &r.outlet, &r.device, &r.code, &r.status)
			if err != nil {
				t.Fatal(err)
			}
			return r
		}

		full := auth.LoginEvent{Reason: auth.ReasonWrongPassword, UserID: uid, UserName: "Budi", Email: "budi@x.id",
			App: auth.AppPOS, IP: "1.2.3.4", UserAgent: "UA", DeviceID: did, OutletID: oid, TerminalCode: "AB",
			TerminalStatus: auth.TerminalVerified}
		if err := store.RecordLoginEvent(ctx, full); err != nil {
			t.Fatal(err)
		}
		want := row{"failure", "wrong_password", uid, "Budi", "budi@x.id", "pos", "1.2.3.4", "UA", oid, did, "AB", "verified"}
		if got := read(); got != want {
			t.Fatalf("failure round trip: got %+v want %+v", got, want)
		}

		clean()
		ok := full
		ok.Success, ok.Reason = true, ""
		if err := store.RecordLoginEvent(ctx, ok); err != nil {
			t.Fatal(err)
		}
		want.result, want.reason = "success", "-"
		if got := read(); got != want {
			t.Fatalf("success round trip: got %+v want %+v", got, want)
		}

		clean()
		unv := auth.LoginEvent{Success: true, App: auth.AppPOS, OutletID: oid, DeviceID: did, TerminalCode: "AB",
			TerminalStatus: auth.TerminalUnverified}
		if err := store.RecordLoginEvent(ctx, unv); err != nil {
			t.Fatal(err)
		}
		if got := read(); got.outlet != "" || got.device != "" || got.code != "" || got.status != "unverified" || got.userID != "" {
			t.Fatalf("unverified terminal not blanked: %+v", got)
		}
	})

	t.Run("verify_terminal", func(t *testing.T) {
		const (
			oid  = "00000000-0000-4000-8e00-0000000000d1"
			oid2 = "00000000-0000-4000-8e00-0000000000d2"
			did  = "00000000-0000-4000-8e00-0000000000e2"
		)
		exec(`INSERT INTO outlets(id,name) VALUES($1,'LH outlet 2')`, oid2)
		exec(`INSERT INTO pos_devices(device_id,outlet_id,code) VALUES($1,$2,'ZQ')`, did, oid)
		if code, ok, err := store.VerifyLoginTerminal(ctx, did, oid); err != nil || !ok || code != "ZQ" {
			t.Fatalf("registered pair: %q %v %v", code, ok, err)
		}
		if code, ok, err := store.VerifyLoginTerminal(ctx, did, oid2); err != nil || ok || code != "" {
			t.Fatalf("other outlet: %q %v %v", code, ok, err)
		}
		if code, ok, err := store.VerifyLoginTerminal(ctx, "00000000-0000-4000-8e00-0000000000ff", oid); err != nil || ok || code != "" {
			t.Fatalf("unknown device: %q %v %v", code, ok, err)
		}
	})

	t.Run("sync_version_touch", func(t *testing.T) {
		const (
			oidA = "00000000-0000-4000-8e20-0000000000a1"
			oidB = "00000000-0000-4000-8e20-0000000000b1"
			usrA = "00000000-0000-4000-8e20-0000000000c1"
			dev1 = "00000000-0000-4000-8e20-0000000000d1"
			dev2 = "00000000-0000-4000-8e20-0000000000d2"
			dev3 = "00000000-0000-4000-8e20-0000000000d3"
			dev4 = "00000000-0000-4000-8e20-0000000000d4"
			dev5 = "00000000-0000-4000-8e20-0000000000d5"
		)
		exec(`INSERT INTO outlets(id,name) VALUES($1,'LH touch A'),($2,'LH touch B')`, oidA, oidB)
		exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id) VALUES($1,'lh-touch@example.test','x','LH touch','cashier',$2)`, usrA, oidA)
		for i, d := range []string{dev1, dev2, dev3, dev4} {
			exec(`INSERT INTO pos_devices(device_id,outlet_id,code) VALUES($1,$2,$3)`, d, oidA, fmt.Sprintf("Y%c", 'A'+i))
		}
		exec(`INSERT INTO pos_devices(device_id,outlet_id,code) VALUES($1,$2,'YE')`, dev5, oidA)
		exec(`INSERT INTO pos_devices(device_id,outlet_id,code) VALUES($1,$2,'YF')`, dev5, oidB)

		rd, wr := read.New(pool), write.New(pool)
		secret := []byte("LH-TOUCH-SYNTHETIC-KEY-0123456789abcdef")
		eng := syncpkg.New(pool, rd, service.NewOrderService(pool), wr)
		eng.ContactKey = syncpkg.DeriveContactKey(secret)
		h := New(rd, nil, store, wr, nil, eng, nil)
		tok, err := auth.IssueAccess(secret, time.Hour, usrA, "cashier", oidA, []string{"create_order"})
		if err != nil {
			t.Fatal(err)
		}
		router := chi.NewRouter()
		router.With(mw.RequireAuth(&config.Config{AccessSecret: secret})).Get("/sync/version", h.SyncVersion)
		poll := func(query string) int {
			t.Helper()
			r := httptest.NewRequest(http.MethodGet, "/sync/version?"+query, nil)
			r.Header.Set("Authorization", "Bearer "+tok)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			return w.Code
		}
		type dev struct {
			seen, versionSeen bool
			app               *string
			code              *int
		}
		read1 := func(id, outlet string) dev {
			t.Helper()
			var d dev
			if err := pool.QueryRow(ctx, `SELECT last_seen_at IS NOT NULL, version_seen_at IS NOT NULL, app_version, native_version_code
			  FROM pos_devices WHERE device_id=$1 AND outlet_id=$2`, id, outlet).Scan(&d.seen, &d.versionSeen, &d.app, &d.code); err != nil {
				t.Fatal(err)
			}
			return d
		}

		t.Run("with_version", func(t *testing.T) {
			if code := poll("deviceId=" + dev1 + "&appVersion=2.29.0&nativeVersionCode=14"); code != 200 {
				t.Fatalf("poll = %d", code)
			}
			d := read1(dev1, oidA)
			if !d.seen || !d.versionSeen || d.app == nil || *d.app != "2.29.0" || d.code == nil || *d.code != 14 {
				t.Fatalf("row = %+v, want 2.29.0 / 14 with both timestamps set", d)
			}
		})

		t.Run("old_tablet", func(t *testing.T) {
			exec(`UPDATE pos_devices SET app_version='2.28.0', native_version_code=13 WHERE device_id=$1`, dev2)
			if code := poll("deviceId=" + dev2); code != 200 {
				t.Fatalf("poll = %d", code)
			}
			d := read1(dev2, oidA)
			if !d.seen || d.versionSeen || d.app == nil || *d.app != "2.28.0" || d.code == nil || *d.code != 13 {
				t.Fatalf("row = %+v, want last_seen_at set and version columns untouched", d)
			}
		})

		t.Run("invalid_sent", func(t *testing.T) {
			exec(`UPDATE pos_devices SET app_version='2.28.0', native_version_code=13 WHERE device_id=$1`, dev3)
			if code := poll("deviceId=" + dev3 + "&appVersion=x&nativeVersionCode=0"); code != 200 {
				t.Fatalf("poll = %d, want 200 (invalid values are never refused)", code)
			}
			d := read1(dev3, oidA)
			if !d.seen || !d.versionSeen || d.app != nil || d.code != nil {
				t.Fatalf("row = %+v, want NULL version columns and version_seen_at set", d)
			}
		})

		t.Run("unregistered_no_insert", func(t *testing.T) {
			before := count(`SELECT count(*) FROM pos_devices`)
			if code := poll("deviceId=00000000-0000-4000-8e20-0000000000ee&appVersion=2.29.0&nativeVersionCode=14"); code != 200 {
				t.Fatalf("poll = %d", code)
			}
			if after := count(`SELECT count(*) FROM pos_devices`); after != before {
				t.Fatalf("pos_devices rows %d -> %d, want no insert", before, after)
			}
		})

		t.Run("other_outlet_untouched", func(t *testing.T) {
			if code := poll("deviceId=" + dev5 + "&appVersion=2.29.0&nativeVersionCode=14"); code != 200 {
				t.Fatalf("poll = %d", code)
			}
			if d := read1(dev5, oidA); !d.seen || !d.versionSeen {
				t.Fatalf("polled outlet row = %+v", d)
			}
			if d := read1(dev5, oidB); d.seen || d.versionSeen || d.app != nil {
				t.Fatalf("other outlet row = %+v, want untouched", d)
			}
		})
	})

	t.Run("purge_bounded", func(t *testing.T) {
		clean()
		exec(`UPDATE app_settings SET login_history_days=30 WHERE id=1`)
		defer exec(`UPDATE app_settings SET login_history_days=180 WHERE id=1`)
		for i := 0; i < 5; i++ {
			exec(`INSERT INTO login_events(result,app,occurred_at) VALUES('success','pos', now() - interval '31 days' - $1 * interval '1 minute')`, i)
		}
		for i := 0; i < 2; i++ {
			exec(`INSERT INTO login_events(result,app,occurred_at) VALUES('success','pos', now() - interval '29 days')`)
		}
		for _, want := range []int64{3, 2, 0} {
			n, err := store.PurgeLoginEvents(ctx, 3)
			if err != nil || n != want {
				t.Fatalf("purge = %d, %v; want %d", n, err, want)
			}
		}
		if n := count(`SELECT count(*) FROM login_events`); n != 2 {
			t.Fatalf("rows left = %d, want 2", n)
		}
	})

	// ---- GET /login-events (Task 5). Each subtest below is self-contained: it starts from clean() and
	// creates its own outlets/users with ids that no other subtest uses.
	const (
		lBSD   = "00000000-0000-4000-8e10-000000000001"
		lLWB   = "00000000-0000-4000-8e10-000000000002"
		lAdmin = "00000000-0000-4000-8e10-0000000000a1"
		lCash1 = "00000000-0000-4000-8e10-0000000000b1"
		lCash2 = "00000000-0000-4000-8e10-0000000000b2"
		lDev1  = "00000000-0000-4000-8e10-0000000000d1"
		lDev2  = "00000000-0000-4000-8e10-0000000000d2"
	)
	seedOutlets := func() {
		t.Helper()
		exec(`INSERT INTO outlets(id,name) VALUES($1,'LH BSD'),($2,'LH LWB') ON CONFLICT (id) DO NOTHING`, lBSD, lLWB)
	}
	type seed struct {
		email, name, ip, app, reason, userID, outlet, device string
		terminal                                             string // none|verified|unverified
		age                                                  time.Duration
	}
	record := func(s seed) {
		t.Helper()
		if s.app == "" {
			s.app = auth.AppPOS
		}
		if s.terminal == "" {
			s.terminal = auth.TerminalNone
		}
		ev := auth.LoginEvent{Success: s.reason == "", Reason: auth.LoginReason(s.reason), UserID: s.userID,
			UserName: s.name, Email: s.email, App: s.app, IP: s.ip, OutletID: s.outlet, DeviceID: s.device,
			TerminalCode: "T1", TerminalStatus: s.terminal}
		if err := store.RecordLoginEvent(ctx, ev); err != nil {
			t.Fatal(err)
		}
		exec(`UPDATE login_events SET occurred_at = now() - $2 * interval '1 second' WHERE email=$1 AND user_name=$3`,
			s.email, int64(s.age/time.Second), s.name)
	}
	type tok struct {
		role  string
		perms []string
		cov   coverage.Coverage
	}
	viewer := []string{"view_login_history"}
	call := func(h *Handlers, who tok, query string) (int, string, []map[string]any, int) {
		t.Helper()
		router := chi.NewRouter()
		router.With(mw.RequirePermission("view_login_history")).Get("/login-events", h.LoginEvents)
		r := httptest.NewRequest(http.MethodGet, "/login-events"+query, nil)
		c := context.WithValue(r.Context(), auth.CtxRole, who.role)
		c = context.WithValue(c, auth.CtxPerms, who.perms)
		c = context.WithValue(c, auth.CtxCoverage, who.cov)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r.WithContext(c))
		var out struct {
			Error string              `json:"error"`
			Data  []map[string]any    `json:"data"`
			Meta  struct{ Total int } `json:"meta"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out.Error, out.Data, out.Meta.Total
	}
	emails := func(rows []map[string]any) []string {
		out := []string{}
		for _, r := range rows {
			out = append(out, r["email"].(string))
		}
		return out
	}
	newH := func() *Handlers { return New(read.New(pool), nil, store, nil, nil, nil, nil) }
	admin := tok{role: "admin"}

	// The scope fixture: one row per case of the scoping rules.
	seedScope := func() {
		t.Helper()
		clean()
		seedOutlets()
		record(seed{email: "admin@lh.test", name: "Admin", ip: "10.0.0.1", app: auth.AppBackoffice, userID: lAdmin, age: 1 * time.Minute})
		record(seed{email: "bsd-ok@lh.test", name: "Kasir BSD", ip: "10.0.0.2", userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: 2 * time.Minute})
		record(seed{email: "bsd-bad@lh.test", name: "Kasir BSD", ip: "10.0.0.3", reason: "wrong_password", userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: 3 * time.Minute})
		record(seed{email: "lwb-ok@lh.test", name: "Kasir LWB", ip: "10.0.0.4", userID: lCash2, outlet: lLWB, device: lDev2, terminal: auth.TerminalVerified, age: 4 * time.Minute})
		record(seed{email: "ghost@lh.test", name: "", ip: "10.0.0.5", reason: "unknown_email", age: 5 * time.Minute})
		record(seed{email: "other@lh.test", name: "Other", ip: "10.0.0.6", app: auth.AppOther, age: 6 * time.Minute})
		record(seed{email: "old@lh.test", name: "Kasir BSD", ip: "10.0.0.7", userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: 200 * 24 * time.Hour})
	}

	t.Run("list_admin_all", func(t *testing.T) {
		seedScope()
		code, msg, rows, total := call(newH(), admin, "")
		if code != 200 {
			t.Fatalf("admin list = %d %s", code, msg)
		}
		want := []string{"admin@lh.test", "bsd-ok@lh.test", "bsd-bad@lh.test", "lwb-ok@lh.test", "ghost@lh.test", "other@lh.test"}
		if got := emails(rows); strings.Join(got, ",") != strings.Join(want, ",") || total != 6 {
			t.Fatalf("admin rows = %v (total %d), want %v (newest first, no 200-day-old row)", got, total, want)
		}
		for _, r := range rows {
			verified := r["terminalStatus"] == "verified"
			name, has := r["outletName"].(string)
			if verified != (has && name != "") {
				t.Fatalf("outletName on %v = %v, want set only on verified rows", r["email"], r["outletName"])
			}
		}
		if rows[1]["outletName"] != "LH BSD" || rows[3]["outletName"] != "LH LWB" {
			t.Fatalf("outletName = %v / %v", rows[1]["outletName"], rows[3]["outletName"])
		}
		if rows[2]["reason"] != "wrong_password" || rows[1]["reason"] != nil {
			t.Fatalf("reason mapping: %v / %v", rows[2]["reason"], rows[1]["reason"])
		}
	})

	t.Run("list_manager_scoped", func(t *testing.T) {
		seedScope()
		h := newH()
		bsd := tok{role: "manager", perms: viewer, cov: coverage.Coverage{OutletIDs: []string{lBSD}}}
		code, msg, rows, total := call(h, bsd, "")
		if got := strings.Join(emails(rows), ","); code != 200 || got != "bsd-ok@lh.test,bsd-bad@lh.test" || total != 2 {
			t.Fatalf("BSD manager = %d %s rows %s total %d, want exactly the 2 BSD rows", code, msg, got, total)
		}
		if _, _, rows, total = call(h, bsd, "?q=admin@lh.test"); len(rows) != 0 || total != 0 {
			t.Fatalf("BSD manager searching the admin email got %v (total %d)", emails(rows), total)
		}
		if _, _, rows, _ = call(h, bsd, "?app=backoffice"); len(rows) != 0 {
			t.Fatalf("BSD manager with app=backoffice got %v", emails(rows))
		}
		if _, _, rows, _ = call(h, bsd, "?app=other"); len(rows) != 0 {
			t.Fatalf("BSD manager with app=other got %v", emails(rows))
		}
		code, msg, _, _ = call(h, bsd, "?outletId="+lLWB)
		if code != 403 || msg != "Outlet di luar cakupan Anda." {
			t.Fatalf("outletId=LWB for a BSD manager = %d %q, want 403", code, msg)
		}
		if code, _, rows, _ = call(h, bsd, "?outletId="+strings.ToUpper(lBSD)); code != 200 || len(rows) != 2 {
			t.Fatalf("own outletId filter = %d rows %d, want 200 and 2", code, len(rows))
		}
		allM := tok{role: "manager", perms: viewer, cov: coverage.Coverage{All: true}}
		_, _, rows, total = call(h, allM, "")
		if got := strings.Join(emails(rows), ","); got != "bsd-ok@lh.test,bsd-bad@lh.test,lwb-ok@lh.test" || total != 3 {
			t.Fatalf("all-outlets manager = %s (total %d), want the 3 verified POS rows", got, total)
		}
		if code, _, _, _ = call(h, allM, "?outletId="+lLWB); code != 200 {
			t.Fatalf("all-outlets manager outletId=LWB = %d, want 200", code)
		}
		none := tok{role: "manager", perms: viewer}
		if code, _, rows, _ = call(h, none, ""); code != 200 || len(rows) != 0 {
			t.Fatalf("manager covering nothing = %d rows %v, want empty", code, emails(rows))
		}
		// A non-admin role never gets the admin scope, whatever its permission or coverage says.
		cash := tok{role: "cashier", perms: viewer, cov: coverage.Coverage{OutletIDs: []string{lLWB}}}
		if _, _, rows, _ = call(h, cash, ""); strings.Join(emails(rows), ",") != "lwb-ok@lh.test" {
			t.Fatalf("permitted cashier at LWB = %v", emails(rows))
		}
	})

	t.Run("list_scope_edges", func(t *testing.T) {
		clean()
		seedOutlets()
		// A verified POS row with no user (unknown email) and an unverified POS row must stay admin-only.
		record(seed{email: "nouser@lh.test", ip: "10.1.0.1", reason: "unknown_email", outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: time.Minute})
		record(seed{email: "unver@lh.test", name: "Unver", ip: "10.1.0.2", userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalUnverified, age: 2 * time.Minute})
		record(seed{email: "ok@lh.test", name: "Ok", ip: "10.1.0.3", userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: 3 * time.Minute})
		// A web sign-in (no native Origin => app=other) that still carries a registered device/outlet pair
		// is stored verified with a user and outlet; managers must not see it (POS-only rule).
		record(seed{email: "web@lh.test", name: "W", ip: "10.1.0.4", app: auth.AppOther, userID: lCash1, outlet: lBSD, device: lDev1, terminal: auth.TerminalVerified, age: 4 * time.Minute})
		h := newH()
		_, _, rows, _ := call(h, tok{role: "manager", perms: viewer, cov: coverage.Coverage{All: true}}, "")
		if got := strings.Join(emails(rows), ","); got != "ok@lh.test" {
			t.Fatalf("all-outlets manager = %s, want only the verified POS row with a user", got)
		}
		_, _, rows, _ = call(h, tok{role: "manager", perms: viewer, cov: coverage.Coverage{OutletIDs: []string{lBSD}}}, "")
		if got := strings.Join(emails(rows), ","); got != "ok@lh.test" {
			t.Fatalf("BSD manager = %s, want only the verified POS row with a user", got)
		}
		_, _, rows, _ = call(h, admin, "")
		if len(rows) != 4 {
			t.Fatalf("admin = %v, want 4", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?outletId="+lBSD); len(rows) != 3 {
			t.Fatalf("admin outletId=BSD = %v, want the 3 verified rows", emails(rows))
		}
	})

	t.Run("login_app_version", func(t *testing.T) {
		clean()
		ver, code := "2.29.0", 14
		withV := auth.LoginEvent{Success: true, UserName: "Versi", Email: "ver@lh.test", App: auth.AppPOS, IP: "10.2.0.1",
			TerminalStatus: auth.TerminalNone, AppVersion: &ver, NativeVersionCode: &code}
		withoutV := auth.LoginEvent{Success: true, UserName: "Tanpa", Email: "nover@lh.test", App: auth.AppPOS, IP: "10.2.0.2",
			TerminalStatus: auth.TerminalNone}
		for _, ev := range []auth.LoginEvent{withV, withoutV} {
			if err := store.RecordLoginEvent(ctx, ev); err != nil {
				t.Fatal(err)
			}
		}
		status, msg, rows, _ := call(newH(), admin, "")
		if status != 200 || len(rows) != 2 {
			t.Fatalf("list = %d %s rows %d", status, msg, len(rows))
		}
		byEmail := map[string]map[string]any{}
		for _, r := range rows {
			byEmail[r["email"].(string)] = r
		}
		if r := byEmail["ver@lh.test"]; r["appVersion"] != "2.29.0" || r["nativeVersionCode"] != float64(14) {
			t.Fatalf("versioned row = %v / %v", r["appVersion"], r["nativeVersionCode"])
		}
		r, ok := byEmail["nover@lh.test"]
		if !ok || r["appVersion"] != nil || r["nativeVersionCode"] != nil {
			t.Fatalf("unversioned row must carry null version, got %v / %v", r["appVersion"], r["nativeVersionCode"])
		}
		if _, present := r["appVersion"]; !present {
			t.Fatal("appVersion key must be present as null")
		}
	})

	t.Run("pos_devices_list", func(t *testing.T) {
		const (
			pdA    = "00000000-0000-4000-8e40-0000000000a1"
			pdB    = "00000000-0000-4000-8e40-0000000000b1"
			devA1  = "00000000-0000-4000-8e40-0000000000d1" // only at A
			devB1  = "00000000-0000-4000-8e40-0000000000d2" // only at B, no version reported
			devRe  = "00000000-0000-4000-8e40-0000000000d3" // re-bound: A (older) then B (newer)
			pdPerm = "manage_settings"
		)
		exec(`INSERT INTO outlets(id,name) VALUES($1,'PD Alfa'),($2,'PD Beta')`, pdA, pdB)
		exec(`INSERT INTO ota_releases(platform,version,url,checksum,native_version_code,created_at) VALUES
		  ('android','2.28.0','u','c',14, now() - interval '2 days'),
		  ('android','2.29.0','u','c',14, now() - interval '1 day'),
		  ('android','2.27.1','u','c',13, now() - interval '3 days')`)
		exec(`INSERT INTO pos_devices(device_id,outlet_id,code,registered_at,last_seen_at,app_version,native_version_code,version_seen_at) VALUES
		  ($1,$4,'PDA1', now() - interval '30 days', now() - interval '1 minute', '2.28.0', 14, now() - interval '1 minute'),
		  ($2,$5,'PDB1', now() - interval '30 days', now() - interval '1 minute', NULL, NULL, NULL),
		  ($3,$4,'PDR1', now() - interval '30 days', now() - interval '2 hours', '2.1', 12, now() - interval '2 hours'),
		  ($3,$5,'PDR2', now() - interval '10 days', now() - interval '1 hour',  '2.29.0', 14, now() - interval '1 hour')`,
			devA1, devB1, devRe, pdA, pdB)
		const ev = `INSERT INTO login_events(result,reason,user_name,app,outlet_id,device_id,terminal_code,terminal_status,occurred_at)
		  VALUES($1,$2,$3,$4,$5,$6,'T1','verified', now() - $7 * interval '1 minute')`
		exec(ev, "success", nil, "Lama", "pos", pdA, devA1, 10)
		exec(ev, "success", nil, "Baru", "pos", pdA, devA1, 5)
		exec(ev, "failure", "wrong_password", "Gagal", "pos", pdA, devA1, 1)
		exec(ev, "success", nil, "Web", "other", pdA, devA1, 2)
		// Newest of all and verified, but a Backoffice sign-in: it must not become the tablet's last user.
		exec(ev, "success", nil, "WebBackoffice", "backoffice", pdA, devA1, 0)
		exec(ev, "success", nil, "SalahOutlet", "pos", pdA, devRe, 1)
		exec(ev, "success", nil, "BenarOutlet", "pos", pdB, devRe, 20)

		h := New(read.New(pool), nil, store, nil, nil, nil, nil)
		type pdRow struct {
			DeviceID, OutletID, OutletName, Code, Status string
			AppVersion, LatestVersion, LastUserName      *string
			Active                                       bool
		}
		call := func(role string, perms []string, cov coverage.Coverage, outlet string) (int, []pdRow) {
			t.Helper()
			router := chi.NewRouter()
			router.With(mw.RequirePermission(pdPerm)).Get("/pos/devices", h.ListPOSDevices)
			r := httptest.NewRequest(http.MethodGet, "/pos/devices", nil)
			c := context.WithValue(r.Context(), auth.CtxRole, role)
			c = context.WithValue(c, auth.CtxPerms, perms)
			c = context.WithValue(c, auth.CtxCoverage, cov)
			if outlet != "" {
				c = context.WithValue(c, auth.CtxOutletID, outlet)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r.WithContext(c))
			var out struct {
				Data struct {
					Devices []pdRow `json:"devices"`
				} `json:"data"`
			}
			if w.Code == 200 {
				if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
					t.Fatalf("decode: %v: %s", err, w.Body.String())
				}
			}
			return w.Code, out.Data.Devices
		}
		// mine keeps only this subtest's tablets: earlier subtests left other pos_devices rows behind.
		mine := func(rows []pdRow) map[string]pdRow {
			out := map[string]pdRow{}
			for _, r := range rows {
				if r.OutletID == pdA || r.OutletID == pdB {
					if _, dup := out[r.DeviceID]; dup {
						t.Fatalf("device %s listed twice", r.DeviceID)
					}
					out[r.DeviceID] = r
				}
			}
			return out
		}

		t.Run("admin_all", func(t *testing.T) {
			code, rows := call("admin", nil, coverage.Coverage{}, "")
			got := mine(rows)
			if code != 200 || len(got) != 3 {
				t.Fatalf("admin = %d, %d of my tablets, want 200 and 3", code, len(got))
			}
			a := got[devA1]
			if a.Code != "PDA1" || a.Status != "behind" || a.LatestVersion == nil || *a.LatestVersion != "2.29.0" ||
				a.AppVersion == nil || *a.AppVersion != "2.28.0" || !a.Active || a.OutletName != "PD Alfa" {
				t.Fatalf("PDA1 = %+v (newest release per code must win)", a)
			}
			if b := got[devB1]; b.Status != "unreported" || b.AppVersion != nil || b.LastUserName != nil {
				t.Fatalf("PDB1 = %+v", b)
			}
		})

		t.Run("rebound_one_row", func(t *testing.T) {
			_, rows := call("admin", nil, coverage.Coverage{}, "")
			r, ok := mine(rows)[devRe]
			if !ok || r.OutletID != pdB || r.Code != "PDR2" || r.Status != "up_to_date" {
				t.Fatalf("re-bound tablet = %+v %v, want the single row at outlet B", r, ok)
			}
		})

		t.Run("manager_scope", func(t *testing.T) {
			code, rows := call("manager", []string{pdPerm}, coverage.Coverage{OutletIDs: []string{pdA}}, pdA)
			got := mine(rows)
			if code != 200 || len(got) != 1 || got[devA1].Code != "PDA1" {
				t.Fatalf("manager at A = %d %v, want only PDA1 (B's and the re-bound tablet are absent)", code, got)
			}
			code, rows = call("manager", []string{pdPerm}, coverage.Coverage{}, "")
			if code != 200 || len(rows) != 0 {
				t.Fatalf("manager with no outlet = %d %d rows, want empty (fail closed)", code, len(rows))
			}
		})

		t.Run("last_user_name", func(t *testing.T) {
			_, rows := call("admin", nil, coverage.Coverage{}, "")
			got := mine(rows)
			if u := got[devA1].LastUserName; u == nil || *u != "Baru" {
				t.Fatalf("PDA1 lastUserName = %v, want Baru (newest verified POS success)", u)
			}
			if u := got[devRe].LastUserName; u == nil || *u != "BenarOutlet" {
				t.Fatalf("re-bound lastUserName = %v, want the sign-in at its current outlet", u)
			}
		})

		t.Run("forbidden_without_perm", func(t *testing.T) {
			if code, _ := call("manager", []string{"manage_inventory"}, coverage.Coverage{All: true}, ""); code != 403 {
				t.Fatalf("manager without manage_settings = %d, want 403", code)
			}
			if code, _ := call("cashier", nil, coverage.Coverage{}, pdA); code != 403 {
				t.Fatalf("cashier = %d, want 403", code)
			}
		})
	})

	t.Run("list_filters", func(t *testing.T) {
		seedScope()
		h := newH()
		_, _, rows, _ := call(h, admin, "?result=failure")
		if got := strings.Join(emails(rows), ","); got != "bsd-bad@lh.test,ghost@lh.test" {
			t.Fatalf("result=failure = %s", got)
		}
		if _, _, rows, _ = call(h, admin, "?result=success"); len(rows) != 4 {
			t.Fatalf("result=success = %v", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?app=backoffice"); strings.Join(emails(rows), ",") != "admin@lh.test" {
			t.Fatalf("app=backoffice = %v", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?app=pos&outletId="+lLWB); strings.Join(emails(rows), ",") != "lwb-ok@lh.test" {
			t.Fatalf("app=pos&outletId=LWB = %v", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?q=10.0.0.4"); strings.Join(emails(rows), ",") != "lwb-ok@lh.test" {
			t.Fatalf("q by ip = %v", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?q=KASIR%20lwb"); strings.Join(emails(rows), ",") != "lwb-ok@lh.test" {
			t.Fatalf("q by name (case-insensitive) = %v", emails(rows))
		}
		if _, _, rows, _ = call(h, admin, "?from=2020-01-01&to=2020-01-02"); len(rows) != 0 {
			t.Fatalf("an old day returned %v", emails(rows))
		}

		// WIB day boundary: 16:59:59Z is still D, 17:00:00Z is already D+1 in Asia/Jakarta.
		wib := time.FixedZone("WIB", 7*3600)
		day := time.Now().In(wib).AddDate(0, 0, -10)
		dayStart := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, wib)
		d0, d1 := dayStart.Format("2006-01-02"), dayStart.AddDate(0, 0, 1).Format("2006-01-02")
		clean()
		record(seed{email: "before@lh.test", name: "B", app: auth.AppOther})
		record(seed{email: "after@lh.test", name: "A", app: auth.AppOther})
		exec(`UPDATE login_events SET occurred_at=$1 WHERE email='before@lh.test'`, dayStart.AddDate(0, 0, 1).Add(-time.Second).UTC())
		exec(`UPDATE login_events SET occurred_at=$1 WHERE email='after@lh.test'`, dayStart.AddDate(0, 0, 1).UTC())
		for _, c := range []struct{ query, want string }{
			{"?from=" + d0 + "&to=" + d0, "before@lh.test"},
			{"?from=" + d1 + "&to=" + d1, "after@lh.test"},
			{"?from=" + d0 + "&to=" + d1, "after@lh.test,before@lh.test"},
			{"?from=" + d1, "after@lh.test"},
			{"?to=" + d0, "before@lh.test"},
		} {
			if _, _, rows, _ = call(h, admin, c.query); strings.Join(emails(rows), ",") != c.want {
				t.Fatalf("%s = %v, want %s", c.query, emails(rows), c.want)
			}
		}

		// q is a literal substring: %, _ and a backslash are escaped.
		clean()
		record(seed{email: "plain@lh.test", name: "Diskon 500 Budi", app: auth.AppOther})
		record(seed{email: "pct@lh.test", name: "Diskon 50% Budi", app: auth.AppOther})
		record(seed{email: "und@lh.test", name: "a_b", app: auth.AppOther})
		record(seed{email: "axb@lh.test", name: "axb", app: auth.AppOther})
		record(seed{email: "bs@lh.test", name: `x\y`, app: auth.AppOther})
		record(seed{email: "xy@lh.test", name: "xzy", app: auth.AppOther})
		for q, want := range map[string]string{"50%": "pct@lh.test", "a_b": "und@lh.test", `x\y`: "bs@lh.test", "%": "pct@lh.test", "_": "und@lh.test"} {
			if _, _, rows, _ = call(h, admin, "?q="+url.QueryEscape(q)); strings.Join(emails(rows), ",") != want {
				t.Fatalf("q=%q = %v, want %s", q, emails(rows), want)
			}
		}
	})

	t.Run("list_validation", func(t *testing.T) {
		clean()
		h := newH()
		for _, q := range []string{"?result=x", "?app=x", "?outletId=nope", "?from=2026-13-01", "?to=2026-02-30x",
			"?q=" + strings.Repeat("a", 101)} {
			if code, _, _, _ := call(h, admin, q); code != 400 {
				t.Fatalf("%s = %d, want 400", q, code)
			}
		}
		if code, _, _, _ := call(h, tok{role: "cashier"}, ""); code != 403 {
			t.Fatalf("cashier without view_login_history = %d, want 403", code)
		}
		if code, _, _, _ := call(h, tok{role: "manager", perms: []string{"manage_inventory"}, cov: coverage.Coverage{All: true}}, ""); code != 403 {
			t.Fatalf("manager without view_login_history = %d, want 403", code)
		}
		for i := 0; i < 3; i++ {
			record(seed{email: fmt.Sprintf("p%d@lh.test", i), name: "P", app: auth.AppOther, age: time.Duration(i) * time.Minute})
		}
		code, _, rows, total := call(h, admin, "?limit=2&page=2")
		if code != 200 || len(rows) != 1 || total != 3 || rows[0]["email"] != "p2@lh.test" {
			t.Fatalf("page 2 of 2 = %d %v total %d", code, emails(rows), total)
		}
	})

	t.Run("list_purges_expired_once_per_hour", func(t *testing.T) {
		clean()
		exec(`UPDATE app_settings SET login_history_days=30 WHERE id=1`)
		defer exec(`UPDATE app_settings SET login_history_days=180 WHERE id=1`)
		insert := func(email string, days int) {
			exec(`INSERT INTO login_events(result,app,email,occurred_at) VALUES('success','other',$1, now() - $2 * interval '1 day')`, email, days)
		}
		insert("fresh@lh.test", 1)
		insert("expired1@lh.test", 40)
		h := newH()
		_, _, rows, _ := call(h, admin, "")
		if strings.Join(emails(rows), ",") != "fresh@lh.test" {
			t.Fatalf("first list = %v", emails(rows))
		}
		if n := count(`SELECT count(*) FROM login_events WHERE email='expired1@lh.test'`); n != 0 {
			t.Fatalf("first list left the expired row (%d)", n)
		}
		insert("expired2@lh.test", 41)
		_, _, rows, _ = call(h, admin, "")
		if strings.Join(emails(rows), ",") != "fresh@lh.test" {
			t.Fatalf("rows older than the setting were returned: %v", emails(rows))
		}
		if n := count(`SELECT count(*) FROM login_events WHERE email='expired2@lh.test'`); n != 1 {
			t.Fatalf("second list within the hour purged again (%d rows left, want 1)", n)
		}
	})

	// ---- Retention setting (Task 6): admin-only change, 30-730, checked inside the settings tx.
	t.Run("settings_retention", func(t *testing.T) {
		defer exec(`UPDATE app_settings SET login_history_days=180 WHERE id=1`)
		exec(`UPDATE app_settings SET login_history_days=180 WHERE id=1`)
		h := New(read.New(pool), nil, store, write.New(pool), nil, nil, nil)
		do := func(role, method string, body map[string]any) (int, string, map[string]any) {
			t.Helper()
			router := chi.NewRouter()
			router.Get("/settings/app", h.AppSettings)
			router.Put("/settings/app", h.UpdateAppSettings)
			var rdr *strings.Reader
			if body != nil {
				b, _ := json.Marshal(body)
				rdr = strings.NewReader(string(b))
			} else {
				rdr = strings.NewReader("")
			}
			r := httptest.NewRequest(method, "/settings/app", rdr)
			r.Header.Set("Content-Type", "application/json")
			c := context.WithValue(r.Context(), auth.CtxRole, role)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r.WithContext(c))
			var out struct {
				Error string         `json:"error"`
				Data  map[string]any `json:"data"`
			}
			_ = json.Unmarshal(w.Body.Bytes(), &out)
			return w.Code, out.Error, out.Data
		}
		stored := func() int { return count(`SELECT login_history_days FROM app_settings WHERE id=1`) }
		base := func(extra map[string]any) map[string]any {
			b := map[string]any{"taxEnabled": false, "taxRate": 0, "roundingEnabled": false, "roundingType": "none",
				"autoOpenShift": false, "allowNegativeStock": false, "paymentMethods": []any{}, "receipt": map[string]any{}}
			for k, v := range extra {
				b[k] = v
			}
			return b
		}

		code, msg, data := do("admin", http.MethodGet, nil)
		if code != 200 || data["loginHistoryDays"] != float64(180) {
			t.Fatalf("GET = %d %s %v", code, msg, data["loginHistoryDays"])
		}
		if code, msg, _ := do("admin", http.MethodPut, base(map[string]any{"loginHistoryDays": 90})); code != 200 || stored() != 90 {
			t.Fatalf("admin PUT 90 = %d %s stored %d", code, msg, stored())
		}
		for _, bad := range []int{29, 731} {
			code, msg, _ := do("admin", http.MethodPut, base(map[string]any{"loginHistoryDays": bad}))
			if code != 400 || msg != "Lama simpan riwayat login harus 30-730 hari." || stored() != 90 {
				t.Fatalf("admin PUT %d = %d %q stored %d", bad, code, msg, stored())
			}
		}
		// A manager saving the settings form unchanged (the field present but equal, or absent) passes.
		if code, msg, _ := do("manager", http.MethodPut, base(map[string]any{"loginHistoryDays": 90})); code != 200 {
			t.Fatalf("manager unchanged = %d %s", code, msg)
		}
		if code, msg, _ := do("manager", http.MethodPut, base(nil)); code != 200 || stored() != 90 {
			t.Fatalf("manager absent = %d %s stored %d", code, msg, stored())
		}
		code, msg, _ = do("manager", http.MethodPut, base(map[string]any{"loginHistoryDays": 60}))
		if code != 403 || msg != "Hanya admin yang bisa mengubah lama simpan riwayat login." || stored() != 90 {
			t.Fatalf("manager 60 = %d %q stored %d", code, msg, stored())
		}
	})
}
