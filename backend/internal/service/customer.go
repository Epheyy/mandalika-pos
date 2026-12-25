package service

import (
	"context"
	"errors"
	"fmt"
	"github.com/mandalika/pos-backend/internal/apperr"
	"log/slog"

	"github.com/jackc/pgx/v5"
)

// resolveMergedCustomer follows customers.merged_into to the terminal (non-merged)
// keeper id, so an order placed against a stale/tombstoned dup id (e.g. from an
// offline POS cache that synced late) lands on the live keeper. Capped + cycle-safe.
func resolveMergedCustomer(ctx context.Context, tx pgx.Tx, id string) (string, error) {
	cur := id
	for i := 0; i < 10; i++ {
		var mi *string
		err := tx.QueryRow(ctx, `SELECT merged_into FROM customers WHERE id=$1`, cur).Scan(&mi)
		if errors.Is(err, pgx.ErrNoRows) {
			return cur, nil // unknown id: leave as-is, downstream load handles it
		}
		if err != nil {
			return "", fmt.Errorf("resolve merged customer: %w", err)
		}
		if mi == nil || *mi == "" {
			return cur, nil // terminal: not merged
		}
		cur = *mi
	}
	return cur, nil // hop cap reached (defensive); use the furthest resolved id
}

// CreateCustomerInput is an offline-created customer flushed from the POS outbox.
// The client generates the UUID so a queued order can reference it before it
// reaches the server.
type CreateCustomerInput struct {
	ID    string
	Name  string
	Phone string
	Email string
}

// CreateCustomer inserts a customer using the client-provided UUID, so offline
// new-customer creation works and is replay-safe. It never overwrites an existing row.
func (s *OrderService) CreateCustomer(ctx context.Context, in CreateCustomerInput) (string, error) {
	if in.Name == "" || in.Phone == "" {
		return "", apperr.New(apperr.Rejected, "customer requires name and phone")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	id, err := s.CreateCustomerTx(ctx, tx, in)
	if err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

// CreateCustomerTx is CreateCustomer inside a caller-owned transaction. An id that
// already exists is only accepted when the stored name and phone equal the input
// (an identical replay under a new idempotency key); otherwise it is a Conflict and
// the stored row is left untouched. The stored row is never modified. Email is
// deliberately NOT compared: the cashier lookup exposes id/name/phone but not email,
// so an ok-vs-conflict answer on email would let a cashier guess it. The error never
// echoes the stored row's data.
func (s *OrderService) CreateCustomerTx(ctx context.Context, tx pgx.Tx, in CreateCustomerInput) (string, error) {
	if in.Name == "" || in.Phone == "" {
		return "", apperr.New(apperr.Rejected, "customer requires name and phone")
	}
	// A tablet that sends the creation of a customer deleted since gets ok and writes nothing:
	// the row was removed (recorded in customer_deletions) or blanked (below).
	if in.ID != "" {
		var removed bool
		if err := tx.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM customer_deletions WHERE customer_id=$1::uuid)`, in.ID).Scan(&removed); err != nil {
			return "", fmt.Errorf("create customer: %w", err)
		}
		if removed {
			return in.ID, nil
		}
	}
	var id string
	err := tx.QueryRow(ctx, `
		INSERT INTO customers (id, name, phone, email)
		VALUES (COALESCE(NULLIF($1,'')::uuid, gen_random_uuid()), $2, $3, $4)
		ON CONFLICT (id) DO NOTHING
		RETURNING id`,
		in.ID, in.Name, in.Phone, nullStr(in.Email)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		// Id already taken (in.ID is non-empty here: an empty id gets a fresh uuid).
		var same, deleted bool
		if err := tx.QueryRow(ctx, `
			SELECT id::text, name = $2 AND phone = $3, deleted_at IS NOT NULL
			FROM customers WHERE id = $1::uuid`,
			in.ID, in.Name, in.Phone).Scan(&id, &same, &deleted); err != nil {
			return "", fmt.Errorf("create customer: read back existing: %w", err)
		}
		if deleted {
			return id, nil
		}
		if !same {
			return "", apperr.New(apperr.Conflict, "ID pelanggan sudah dipakai pelanggan lain; data tidak diubah")
		}
		return id, nil // identical replay: nothing to change, no new dup candidate
	}
	if err != nil {
		return "", fmt.Errorf("create customer: %w", err)
	}
	// SP-CRM-3: if another customer already has this phone, record a duplicate
	// candidate for the future backoffice merge tool. Best-effort — never blocks
	// the create (the in-flight order depends on it). Runs in a savepoint so a
	// failure here cannot abort the surrounding transaction.
	if dupErr := recordDupCandidate(ctx, tx, id, in.Phone); dupErr != nil {
		slog.Warn("dup candidate insert failed (best-effort)", "new_id", id, "err", dupErr)
	}
	return id, nil
}

func recordDupCandidate(ctx context.Context, tx pgx.Tx, id, phone string) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer sp.Rollback(ctx)
	var existingID string
	// Same normalized phone (0812..., 62812... and +62 812... are one number; migration 0080),
	// or the identical raw text when the value does not normalize. Merged-away rows never match.
	err = sp.QueryRow(ctx,
		`SELECT id FROM (
		   (SELECT x.id, x.created_at FROM customers x
		     WHERE x.phone_norm = (SELECT phone_norm FROM customers WHERE id = $2) AND x.phone_norm <> ''
		       AND x.merged_into IS NULL AND x.id <> $2)
		   UNION ALL
		   (SELECT x.id, x.created_at FROM customers x
		     WHERE x.phone = $1 AND x.merged_into IS NULL AND x.id <> $2)
		 ) m ORDER BY created_at ASC, id ASC LIMIT 1`,
		phone, id).Scan(&existingID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if existingID == "" {
		return nil
	}
	if _, err = sp.Exec(ctx,
		`INSERT INTO customer_dup_candidates (new_customer_id, existing_customer_id, phone)
		 VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, id, existingID, phone); err != nil {
		return err
	}
	return sp.Commit(ctx)
}
