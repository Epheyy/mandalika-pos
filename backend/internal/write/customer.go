package write

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

type Customer struct {
	Name        string `json:"name"`
	Phone       string `json:"phone"`
	Email       string `json:"email"`
	Birthday    string `json:"birthday"`
	Anniversary string `json:"anniversary"`
	Notes       string `json:"notes"`
}

func (r *Repo) CreateCustomer(ctx context.Context, c Customer) (string, error) {
	var id string
	err := r.tx(ctx, "customers", func(t pgx.Tx) error {
		e := t.QueryRow(ctx,
			`INSERT INTO customers (name, phone, email, birthday, anniversary, notes)
			 VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
			c.Name, c.Phone, nullStr(c.Email),
			nullDate(c.Birthday), nullDate(c.Anniversary), nullStr(c.Notes)).Scan(&id)
		if e != nil {
			return e
		}
		return flagDupCandidate(ctx, t, id)
	})
	return id, err
}

func (r *Repo) UpdateCustomer(ctx context.Context, id string, c Customer) error {
	return r.tx(ctx, "customers", func(t pgx.Tx) error {
		ct, e := t.Exec(ctx,
			`UPDATE customers SET name=$1, phone=$2, email=$3,
			   birthday=$4, anniversary=$5, notes=$6 WHERE id=$7 AND deleted_at IS NULL`,
			c.Name, c.Phone, nullStr(c.Email),
			nullDate(c.Birthday), nullDate(c.Anniversary), nullStr(c.Notes), id)
		if e != nil {
			return e
		}
		if ct.RowsAffected() == 0 {
			return ErrNotFound
		}
		return flagDupCandidate(ctx, t, id)
	})
}

// deletedCustomerName stands in for the name on a deleted customer's empty record and for the
// reason of its manual points rows.
const deletedCustomerName = "Pelanggan dihapus"

// DeleteCustomer blanks the personal data of a customer and of every record merged into it, and
// keeps the rows marked as deleted, so nothing that points at them breaks. Sales and their
// receipts keep the name. An id that was merged away, or is already deleted, is ErrNotFound.
func (r *Repo) DeleteCustomer(ctx context.Context, id string) error {
	return retryBusy(ctx, func() error {
		return r.tx(ctx, "customers", func(t pgx.Tx) error { return deleteCustomerTx(ctx, t, id) })
	})
}

// customerChain is id and every customer merged into it, directly or through another one.
func customerChain(ctx context.Context, t pgx.Tx, id string) ([]string, error) {
	var ids []string
	err := t.QueryRow(ctx, `
		WITH RECURSIVE chain AS (
		  SELECT id FROM customers WHERE id=$1
		  UNION
		  SELECT c.id FROM customers c JOIN chain ON c.merged_into = chain.id)
		SELECT COALESCE(array_agg(id::text ORDER BY id), '{}') FROM chain`, id).Scan(&ids)
	return ids, err
}

// lockLiveCustomer holds off a delete of the customer while a row that belongs to it is written.
func lockLiveCustomer(ctx context.Context, t pgx.Tx, id string) error {
	var one int
	err := t.QueryRow(ctx,
		`SELECT 1 FROM customers WHERE id=$1 AND deleted_at IS NULL FOR KEY SHARE`, id).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func deleteCustomerTx(ctx context.Context, t pgx.Tx, id string) error {
	ids, err := customerChain(ctx, t, id)
	if err != nil {
		return err
	}
	// Lock order: assigned codes (as a sale takes them), duplicate candidates (as a merge takes
	// them), then the customer and the records merged into it.
	if _, err := t.Exec(ctx,
		`SELECT id FROM discount_codes WHERE customer_id = ANY($1::uuid[]) ORDER BY code FOR UPDATE`, ids); err != nil {
		return err
	}
	if _, err := t.Exec(ctx,
		`SELECT id FROM customer_dup_candidates
		  WHERE new_customer_id = ANY($1::uuid[]) OR existing_customer_id = ANY($1::uuid[])
		  ORDER BY id FOR UPDATE`, ids); err != nil {
		return err
	}
	// FOR UPDATE, not the weaker lock a plain UPDATE takes: writers of child rows must wait.
	var one int
	err = t.QueryRow(ctx,
		`SELECT 1 FROM customers WHERE id=$1 AND merged_into IS NULL AND deleted_at IS NULL FOR UPDATE`, id).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	// Read again: a merge into this customer needs the lock held now, so the chain is final.
	if ids, err = customerChain(ctx, t, id); err != nil {
		return err
	}
	if _, err := t.Exec(ctx,
		`SELECT 1 FROM customers WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, ids); err != nil {
		return err
	}

	// An assigned code keeps its row, switched off and never unassigned (it must not become a public
	// code). Its text can name the person, so only a hash of it stays: a sale rung with the code
	// before this delete is still recognised.
	codes, err := t.Exec(ctx,
		`UPDATE discount_codes SET retired_code_hash=encode(sha256(convert_to(code,'UTF8')),'hex'),
		   code='deleted-' || id::text, is_active=false, version=version+1
		  WHERE customer_id = ANY($1::uuid[]) AND retired_code_hash IS NULL`, ids)
	if err != nil {
		return err
	}
	if codes.RowsAffected() > 0 {
		if err := bumpVersion(ctx, t, "discountCodes"); err != nil {
			return err
		}
	}
	for _, q := range []string{
		`DELETE FROM customer_dup_candidates WHERE new_customer_id = ANY($1::uuid[]) OR existing_customer_id = ANY($1::uuid[])`,
		`DELETE FROM customer_interactions WHERE customer_id = ANY($1::uuid[])`,
		`DELETE FROM customer_tags WHERE customer_id = ANY($1::uuid[])`,
		`UPDATE customer_merges SET dup_snapshot='{}'::jsonb, field_choices='{}'::jsonb
		  WHERE keeper_id = ANY($1::uuid[]) OR dup_id = ANY($1::uuid[])`,
		// Sales are unlinked and keep their name, so a later refund or void writes nothing to the
		// empty record.
		`UPDATE orders SET customer_id=NULL WHERE customer_id = ANY($1::uuid[])`,
	} {
		if _, err := t.Exec(ctx, q, ids); err != nil {
			return err
		}
	}
	// Merge and manual rows are free text that can name the person.
	if _, err := t.Exec(ctx,
		`UPDATE point_transactions SET reason=$2 WHERE customer_id = ANY($1::uuid[]) AND type='adjust'`,
		ids, deletedCustomerName); err != nil {
		return err
	}
	// A customer creation parked for review carries the contact data; its id is kept.
	if _, err := t.Exec(ctx,
		`UPDATE sync_review_items SET payload = payload - 'name' - 'phone' - 'email'
		  WHERE op_type='customer_create' AND lower(payload->>'customerId') = ANY($1::text[])`, ids); err != nil {
		return err
	}
	_, err = t.Exec(ctx,
		`UPDATE customers SET name=$2, phone='', email=NULL, birthday=NULL, anniversary=NULL, notes=NULL,
		   points=0, points_debt=0, total_spent=0, visit_count=0, last_visit=NULL, deleted_at=now()
		  WHERE id = ANY($1::uuid[])`, ids, deletedCustomerName)
	return err
}

// flagDupCandidate puts customer id into the Duplikat review queue when another live customer
// has the same normalized phone (0812..., 62812... and +62 812... are one number). It only
// flags, never merges: a human decides in the backoffice. The pair is oriented like the POS
// path (the newer row is "new", the oldest other live row is "existing") and an already-known
// pair, in either direction and whatever its status, is left alone.
func flagDupCandidate(ctx context.Context, t pgx.Tx, id string) error {
	_, err := t.Exec(ctx, `
		INSERT INTO customer_dup_candidates (new_customer_id, existing_customer_id, phone)
		SELECT c.id, e.id, c.phone
		  FROM customers c
		  JOIN LATERAL (
		    SELECT x.id FROM customers x
		     WHERE x.merged_into IS NULL AND x.id <> c.id AND x.phone_norm = c.phone_norm
		     ORDER BY x.created_at, x.id LIMIT 1) e ON true
		 WHERE c.id = $1 AND c.merged_into IS NULL AND c.phone_norm <> ''
		   AND NOT EXISTS (SELECT 1 FROM customer_dup_candidates d
		                    WHERE d.new_customer_id = e.id AND d.existing_customer_id = c.id)
		ON CONFLICT DO NOTHING`, id)
	return err
}
