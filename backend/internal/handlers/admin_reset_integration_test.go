package handlers

import (
	"errors"
	"testing"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/rules"
)

// Admin password reset by email (cmd/seed -reset-admin-password, used by the staging copy script)
// (opt-in fresh synthetic cluster, port 26496, prefix AR).
func TestAdminResetPasswordPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "AR", 26496)
	st := auth.NewStore(pool)
	const (
		email   = "ar-admin@example.test"
		oldPass = "Old-Prod-Passw0rd!"
		newPass = "New-Staging-Passw0rd!"
	)
	id, err := st.CreateUser(ctx, email, oldPass, "AR Admin", "admin", "", nil, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreateUser(ctx, "ar-other@example.test", oldPass, "AR Other", "admin", "", nil, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	hashOf := func(uid string) string {
		t.Helper()
		var h string
		if err := pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id=$1`, uid).Scan(&h); err != nil {
			t.Fatal(err)
		}
		return h
	}
	otherBefore := hashOf(other)

	t.Run("resets only the named account and bumps the session version", func(t *testing.T) {
		var pvBefore int64
		if err := pool.QueryRow(ctx, `SELECT perm_version FROM users WHERE id=$1`, id).Scan(&pvBefore); err != nil {
			t.Fatal(err)
		}
		res, err := st.ResetPasswordByEmail(ctx, email, newPass)
		if err != nil {
			t.Fatal(err)
		}
		if res.Email != email {
			t.Fatalf("result email = %q", res.Email)
		}
		if ok, err := rules.VerifyPassword(newPass, hashOf(id)); err != nil || !ok {
			t.Fatalf("new password does not verify: %v", err)
		}
		if ok, _ := rules.VerifyPassword(oldPass, hashOf(id)); ok {
			t.Fatal("old password still verifies")
		}
		if hashOf(other) != otherBefore {
			t.Fatal("another account was changed")
		}
		var pvAfter int64
		var revoked bool
		if err := pool.QueryRow(ctx, `SELECT perm_version, refresh_revoked_before IS NOT NULL FROM users WHERE id=$1`, id).Scan(&pvAfter, &revoked); err != nil {
			t.Fatal(err)
		}
		if pvAfter != pvBefore+1 || !revoked {
			t.Fatalf("perm_version %d->%d revoked=%v", pvBefore, pvAfter, revoked)
		}
	})

	t.Run("unknown email is not found and changes nothing", func(t *testing.T) {
		before := hashOf(id)
		_, err := st.ResetPasswordByEmail(ctx, "nobody@example.test", newPass)
		if !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
		if hashOf(id) != before {
			t.Fatal("hash changed")
		}
	})

	t.Run("weak password is refused before anything is written", func(t *testing.T) {
		before := hashOf(id)
		if _, err := st.ResetPasswordByEmail(ctx, email, "short"); err == nil {
			t.Fatal("weak password accepted")
		}
		if hashOf(id) != before {
			t.Fatal("hash changed")
		}
	})
}
