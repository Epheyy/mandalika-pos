package handlers

import (
	"strings"
	"testing"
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
		if !strings.Contains(err.Error(), "23514") {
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
}
