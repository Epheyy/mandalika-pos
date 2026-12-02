package handlers

import (
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/rules"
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
}
