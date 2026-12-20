package auth

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/rules"
)

// ResetPasswordByEmail sets a new password for the account with exactly this email and signs it out
// everywhere (same transaction as the admin reset endpoint). It is used by cmd/seed
// -reset-admin-password, which the staging copy script runs after restoring a copy of production
// data, because seeding skips an admin that already exists and the copy carries production's password.
// ErrNotFound when no account has that email.
func (s *Store) ResetPasswordByEmail(ctx context.Context, email, password string) (ResetResult, error) {
	if err := rules.ValidatePassword(password); err != nil {
		return ResetResult{}, fmt.Errorf("password: %w", err)
	}
	var id string
	err := s.Pool.QueryRow(ctx, `SELECT id::text FROM users WHERE email = $1`, email).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResetResult{}, ErrNotFound
	}
	if err != nil {
		return ResetResult{}, err
	}
	hash, err := rules.HashPassword(password)
	if err != nil {
		return ResetResult{}, err
	}
	return s.ResetPassword(ctx, id, hash)
}
