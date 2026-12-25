package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/write"
)

// Helpers for the global row-lock order documented on CreateOrder (A42). They only
// ACQUIRE locks (and create missing stock rows); every stock/code/customer
// mutation stays in its original place.

// lockCodes locks the discount_codes rows named by codes in the database's code
// order and returns the locked codes in that order. activeOnly restricts to active
// rows (the sale path loads only active codes); refund passes false because it
// restores usage on a code even after it was deactivated. Unknown codes match no
// row. codes is never modified. The kept rows of deleted customers' codes that carried one of
// these texts are locked too; the name returned for such a row is its placeholder.
func lockCodes(ctx context.Context, tx pgx.Tx, codes []string, activeOnly bool) ([]string, error) {
	distinct := make([]string, 0, len(codes))
	seen := make(map[string]bool, len(codes))
	for _, c := range codes {
		if c != "" && !seen[c] {
			seen[c] = true
			distinct = append(distinct, c)
		}
	}
	if len(distinct) == 0 {
		return nil, nil
	}
	q := `SELECT code FROM discount_codes WHERE (code = ANY($1)`
	if activeOnly {
		q += ` AND is_active=true`
	}
	q += `) OR retired_code_hash = ANY($2)`
	rows, err := tx.Query(ctx, q+` ORDER BY code FOR UPDATE`, distinct, codeHashes(distinct))
	if err != nil {
		return nil, fmt.Errorf("lock discount codes: %w", err)
	}
	defer rows.Close()
	var locked []string
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return nil, fmt.Errorf("lock discount codes: %w", err)
		}
		locked = append(locked, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("lock discount codes: %w", err)
	}
	return locked, nil
}

// codeHash is discount_codes.retired_code_hash: what stays of a deleted customer's code text.
func codeHash(code string) string {
	sum := sha256.Sum256([]byte(code))
	return hex.EncodeToString(sum[:])
}

func codeHashes(codes []string) []string {
	out := make([]string, len(codes))
	for i, c := range codes {
		out[i] = codeHash(c)
	}
	return out
}

// keptCodeNames maps the code texts stored on an order to the name of the row that takes their use
// back, where that is not the row in use with the text: the placeholder of a deleted customer's kept
// row, or "" when the row the sale used has been removed. This keeps a newer code with the same text
// from getting the use back. The order records the row it used. For a sale from before that record,
// it is the kept row whose owner was deleted after the sale was stored.
func keptCodeNames(ctx context.Context, tx pgx.Tx, orderID string, codes []string) (map[string]string, error) {
	out := map[string]string{}
	if len(codes) == 0 {
		return out, nil
	}
	rows, err := tx.Query(ctx, `
		SELECT t.text, k.code
		  FROM orders o
		 CROSS JOIN unnest($2::text[], $3::text[]) AS t(text, hash)
		 CROSS JOIN LATERAL (
		   SELECT COALESCE(d.code, '') AS code
		     FROM (SELECT (o.applied_discount_code_rows ->> t.text)::uuid AS id) used
		     LEFT JOIN discount_codes d ON d.id = used.id
		    WHERE used.id IS NOT NULL AND (d.id IS NULL OR d.retired_code_hash IS NOT NULL)
		   UNION ALL
		   (SELECT d.code FROM discount_codes d JOIN customers c ON c.id = d.customer_id
		     WHERE o.applied_discount_code_rows ->> t.text IS NULL AND d.retired_code_hash = t.hash
		       AND d.created_at <= o.created_at AND c.deleted_at >= o.created_at
		     ORDER BY c.deleted_at LIMIT 1)) k
		 WHERE o.id = $1`, orderID, codes, codeHashes(codes))
	if err != nil {
		return nil, fmt.Errorf("load kept discount codes: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var text, name string
		if err := rows.Scan(&text, &name); err != nil {
			return nil, fmt.Errorf("load kept discount codes: %w", err)
		}
		out[text] = name
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("load kept discount codes: %w", err)
	}
	return out, nil
}

// orderKeptCodeNames is keptCodeNames for the codes a stored order carries.
func orderKeptCodeNames(ctx context.Context, tx pgx.Tx, orderID string) (map[string]string, error) {
	var single *string
	var codes []string
	err := tx.QueryRow(ctx,
		`SELECT discount_code, COALESCE(applied_discount_codes,'[]'::jsonb) FROM orders WHERE id=$1`, orderID).Scan(&single, &codes)
	if err != nil {
		return nil, fmt.Errorf("load order discount codes: %w", err)
	}
	if len(codes) == 0 && single != nil && *single != "" {
		codes = []string{*single}
	}
	return keptCodeNames(ctx, tx, orderID, codes)
}

// lockResolvedCustomer resolves a (possibly merged-away) customer id to its keeper,
// locks that row, and re-resolves under the lock: a merge that committed between
// the first resolve and the lock would otherwise leave the sale's aggregates on a
// tombstone. If the keeper moved, the new keeper is locked too (the merge that
// moved it has committed, so this cannot extend a live cycle beyond a retryable
// deadlock). A missing row is not an error (a customer created on-device may not
// be synced yet; downstream behavior is unchanged).
func lockResolvedCustomer(ctx context.Context, tx pgx.Tx, id string) (string, error) {
	cur, err := resolveMergedCustomer(ctx, tx, id)
	if err != nil {
		return "", err
	}
	for attempt := 0; attempt < 3; attempt++ {
		if _, err := tx.Exec(ctx, `SELECT 1 FROM customers WHERE id=$1 FOR UPDATE`, cur); err != nil {
			return "", fmt.Errorf("lock customer: %w", err)
		}
		next, err := resolveMergedCustomer(ctx, tx, cur)
		if err != nil {
			return "", err
		}
		if next == cur {
			return cur, nil
		}
		cur = next
	}
	// The keeper kept moving (concurrent merges): nothing is locked for the final id,
	// so never hand it back as if it were; the caller's retry starts over.
	return "", apperr.Wrap(apperr.Busy, write.ErrBusy)
}

// Why a sale was stored without the customer it named (orders.customer_warning_reason).
const (
	CustomerWarnDeleted    = "customer_deleted"
	CustomerWarnNotCreated = "customer_not_created"
)

// lockSaleCustomer locks the customer of a sale and says why the sale must be stored without one:
// the customer was deleted, or its creation was refused. An unknown id without such a record is
// returned as it is: the customer may still be on its way, so the sale is tried again later.
func lockSaleCustomer(ctx context.Context, tx pgx.Tx, id string) (keeper, goneReason string, err error) {
	keeper, err = lockResolvedCustomer(ctx, tx, id)
	if err != nil {
		return "", "", err
	}
	goneReason, err = customerGoneReason(ctx, tx, keeper)
	if err != nil || goneReason != "" {
		return "", goneReason, err
	}
	return keeper, "", nil
}

// customerGoneReason says why the (merge-resolved) customer can no longer be named by a sale;
// empty when it can, or when it is unknown and may still be on its way. It takes no lock.
func customerGoneReason(ctx context.Context, tx pgx.Tx, keeper string) (string, error) {
	var deleted bool
	err := tx.QueryRow(ctx, `SELECT deleted_at IS NOT NULL FROM customers WHERE id=$1`, keeper).Scan(&deleted)
	switch {
	case err == nil && deleted:
		return CustomerWarnDeleted, nil
	case err == nil:
		return "", nil
	case !errors.Is(err, pgx.ErrNoRows):
		return "", fmt.Errorf("load sale customer: %w", err)
	}
	var removed, refused bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS(SELECT 1 FROM customer_deletions WHERE customer_id=$1::uuid),
		       EXISTS(SELECT 1 FROM sync_review_items
		               WHERE op_type='customer_create' AND lower(payload->>'customerId')=lower($2::text))`,
		keeper, keeper).Scan(&removed, &refused); err != nil {
		return "", fmt.Errorf("load sale customer: %w", err)
	}
	switch {
	case removed:
		return CustomerWarnDeleted, nil
	case refused:
		return CustomerWarnNotCreated, nil
	}
	return "", nil
}

// lockStockRowsSorted creates any missing stock rows and then locks every row the
// sale touches in (product_id, variant_size) order. Both steps run in the sorted
// order: a concurrent uncommitted INSERT of the same new key is itself a lock wait,
// so reversed carts can deadlock inside the lazy row creation as well. The caller's
// per-item loop (unchanged) then re-acquires locks this tx already holds.
func lockStockRowsSorted(ctx context.Context, tx pgx.Tx, outletID string, items []OrderItem) error {
	type key struct{ pid, size string }
	seen := make(map[key]bool, len(items))
	var pids, sizes []string
	for _, it := range items {
		if _, err := uuid.Parse(it.ProductID); err != nil {
			return nil // malformed id: leave the per-item loop to fail exactly as before
		}
		k := key{it.ProductID, it.VariantSize}
		if !seen[k] {
			seen[k] = true
			pids = append(pids, it.ProductID)
			sizes = append(sizes, it.VariantSize)
		}
	}
	// The outlet's giveaway row joins the sorted set: the hook decrements it after the
	// sale lines, and locking it only then could deadlock with a sale that sells that
	// same item in another cart order. FOR SHARE (in giveawayKey) keeps the setting
	// stable until commit, so the hook re-reads the same row.
	if gpid, gsize, ok, err := giveawayKey(ctx, tx, outletID); err != nil {
		return err
	} else if ok && !seen[key{gpid, gsize}] {
		seen[key{gpid, gsize}] = true
		pids = append(pids, gpid)
		sizes = append(sizes, gsize)
	}
	if len(pids) < 2 {
		return nil // one row cannot deadlock with itself
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO outlet_variant_stock (outlet_id, product_id, variant_size, stock)
		SELECT $1::uuid, k.pid, k.size, 0
		  FROM (SELECT DISTINCT u.pid, u.size FROM unnest($2::uuid[], $3::text[]) AS u(pid, size)) k
		 WHERE EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=k.pid AND pv.size=k.size)
		 ORDER BY k.pid, k.size
		ON CONFLICT (outlet_id, product_id, variant_size) DO NOTHING`,
		outletID, pids, sizes); err != nil {
		return fmt.Errorf("ensure stock rows: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		SELECT stock FROM outlet_variant_stock
		 WHERE outlet_id=$1 AND (product_id, variant_size) IN (
		   SELECT u.pid, u.size FROM unnest($2::uuid[], $3::text[]) AS u(pid, size))
		 ORDER BY product_id, variant_size FOR UPDATE`,
		outletID, pids, sizes); err != nil {
		return fmt.Errorf("lock stock rows: %w", err)
	}
	return nil
}

// giveawayKey returns the (product_id, variant_size) of the outlet's giveaway item
// (ok only when it is enabled) and takes a FOR SHARE lock on the setting row, so a
// concurrent setting change waits until this sale commits. ok is false with no enabled
// setting (or an outlet id that is not a uuid, which the sale path rejects later exactly
// as before). Only the setting row is locked, never a stock row, so the sorted stock
// lock order is unchanged.
func giveawayKey(ctx context.Context, tx pgx.Tx, outletID string) (pid, size string, ok bool, err error) {
	if _, perr := uuid.Parse(outletID); perr != nil {
		return "", "", false, nil
	}
	var enabled bool
	err = tx.QueryRow(ctx,
		`SELECT product_id::text, variant_size, enabled FROM outlet_giveaways
		  WHERE outlet_id=$1 FOR SHARE`, outletID).Scan(&pid, &size, &enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		pid, size, enabled, err = "", "", false, nil
	}
	if err != nil {
		return "", "", false, fmt.Errorf("lock giveaway setting: %w", err)
	}
	// A disabled row is share-locked too, so it cannot be re-enabled mid-sale. A row that
	// does not exist yet cannot be locked, so the locked key is also recorded tx-locally and
	// the hook decrements only that key (empty = no giveaway): a setting committed after
	// this point is ignored by this sale instead of being decremented outside the lock set.
	locked := ""
	if enabled {
		locked = pid + "|" + size
	}
	if _, err := tx.Exec(ctx, `SELECT set_config('pos.giveaway', $1, true)`, locked); err != nil {
		return "", "", false, fmt.Errorf("record giveaway key: %w", err)
	}
	return pid, size, enabled, nil
}

// lockVoidAndReplacement takes the codes and customers of a void and its replacement in ONE pass
// each, in the global order (A42): the union of the discount codes sorted by code, then the union of
// customers sorted by keeper id. Nothing else is locked here: voidCore locks the original order, the
// shift and the sorted union of both stock sets next, and createOrderTx's own locks are then
// re-entrant. origCodes and origCustomer may be empty (a replacement made after a "later" void).
func lockVoidAndReplacement(ctx context.Context, tx pgx.Tx, origCodes []string, origCustomer string, repl CreateOrderInput) error {
	codes := append([]string(nil), origCodes...)
	switch {
	case len(repl.DiscountCodes) > 0:
		codes = append(codes, repl.DiscountCodes...)
	case repl.DiscountCode != "":
		codes = append(codes, repl.DiscountCode)
	}
	if _, err := lockCodes(ctx, tx, codes, false); err != nil {
		return err
	}
	keepers := map[string]bool{}
	for _, id := range []string{origCustomer, repl.CustomerID} {
		if id == "" {
			continue
		}
		if _, err := uuid.Parse(id); err != nil {
			continue // the sale path rejects it later exactly as before
		}
		keeper, err := resolveMergedCustomer(ctx, tx, id)
		if err != nil {
			return err
		}
		keepers[keeper] = true
	}
	sorted := make([]string, 0, len(keepers))
	for k := range keepers {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)
	for _, k := range sorted {
		if _, err := lockResolvedCustomer(ctx, tx, k); err != nil {
			return err
		}
	}
	return nil
}
