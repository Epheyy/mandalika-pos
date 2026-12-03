package write

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
)

// Database side of the Retur ke Gudang state machine (logic: store_return.go). Every method
// runs inside the caller's transaction (an idempotency receipt claim) and writes one
// inventory_doc_events row per state change. The draft, submit, approve, reject and pre-send
// cancel methods here move no stock; sending and the warehouse check-in are later files.
//
// Lock order: the Retur row, then the transfer row, then the stock rows.

type storeReturnRow struct {
	status, number, outletID, warehouseID, createdBy string
	transferID                                       *string
}

// lockStoreReturn reads the Retur row WITH a row lock (ErrNotFound when missing or not a uuid).
func lockStoreReturn(ctx context.Context, tx pgx.Tx, id string) (storeReturnRow, error) {
	var q storeReturnRow
	if !isUUID(id) {
		return q, ErrNotFound
	}
	e := tx.QueryRow(ctx,
		`SELECT status, number, outlet_id, warehouse_id, created_by, transfer_id
		   FROM store_returns WHERE id=$1 FOR UPDATE`, id).Scan(
		&q.status, &q.number, &q.outletID, &q.warehouseID, &q.createdBy, &q.transferID)
	if errors.Is(e, pgx.ErrNoRows) {
		return q, ErrNotFound
	}
	return q, e
}

// lockOwnStoreReturn is lockStoreReturn for the outlet side: another outlet's Retur is a 404.
func lockOwnStoreReturn(ctx context.Context, tx pgx.Tx, id, outletID string) (storeReturnRow, error) {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return q, e
	}
	if outletID == "" || !sameUUID(q.outletID, outletID) {
		return q, ErrNotFound
	}
	return q, nil
}

// storeReturnLines loads the lines of a Retur in a stable order.
func storeReturnLines(ctx context.Context, tx pgx.Tx, id string) ([]storeReturnLine, error) {
	rows, e := tx.Query(ctx,
		`SELECT l.id, l.product_id, l.variant_size, COALESCE(p.name, ''), l.qty
		   FROM store_return_lines l LEFT JOIN products p ON p.id = l.product_id
		  WHERE l.return_id=$1 ORDER BY l.product_id, l.variant_size, l.id`, id)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var out []storeReturnLine
	for rows.Next() {
		var l storeReturnLine
		if e := rows.Scan(&l.id, &l.pid, &l.size, &l.productName, &l.qty); e != nil {
			return nil, e
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// requireActiveWarehouse refuses a destination that is missing or switched off.
func requireActiveWarehouse(ctx context.Context, tx pgx.Tx, id string) error {
	var active bool
	e := tx.QueryRow(ctx, `SELECT is_active FROM warehouses WHERE id=$1`, id).Scan(&active)
	if errors.Is(e, pgx.ErrNoRows) || (e == nil && !active) {
		return errStoreReturnRejected("Gudang tujuan tidak ditemukan atau tidak aktif.")
	}
	return e
}

func insertStoreReturnLines(ctx context.Context, tx pgx.Tx, id string, lines []StoreReturnLineInput) error {
	for i, l := range lines {
		if _, e := tx.Exec(ctx,
			`INSERT INTO store_return_lines (return_id, position, product_id, variant_size, qty, reason_code, note)
			 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
			id, i+1, l.ProductID, l.VariantSize, l.Qty, l.ReasonCode, nullStr(strings.TrimSpace(l.Note))); e != nil {
			return e
		}
	}
	return nil
}

func storeReturnRefs(lines []StoreReturnLineInput) []variantRef {
	out := make([]variantRef, len(lines))
	for i, l := range lines {
		out[i] = variantRef{l.ProductID, l.VariantSize}
	}
	return out
}

// CreateStoreReturnTx records a draft for outletID (the authenticated scope's outlet).
func (r *Repo) CreateStoreReturnTx(ctx context.Context, tx pgx.Tx, outletID, actor string, in StoreReturnInput) (string, error) {
	if e := validateStoreReturnInput(in); e != nil {
		return "", e
	}
	if e := checkVariantsExist(ctx, tx, storeReturnRefs(in.Lines)); e != nil {
		return "", e
	}
	if e := requireActiveWarehouse(ctx, tx, in.WarehouseID); e != nil {
		return "", e
	}
	no, e := nextDocNo(ctx, tx, "RT", time.Now().Year())
	if e != nil {
		return "", e
	}
	var id string
	if e := tx.QueryRow(ctx,
		`INSERT INTO store_returns (number, outlet_id, warehouse_id, note, created_by)
		 VALUES ($1,$2,$3,$4,$5) RETURNING id`,
		no, outletID, in.WarehouseID, nullStr(strings.TrimSpace(in.Note)), actor).Scan(&id); e != nil {
		return "", e
	}
	if e := insertStoreReturnLines(ctx, tx, id, in.Lines); e != nil {
		return "", e
	}
	return id, insertDocEvent(ctx, tx, docTypeStoreReturn, id, "created", actor, "", map[string]any{"number": no})
}

// UpdateStoreReturnTx replaces a draft's warehouse, note and lines (drafts only).
func (r *Repo) UpdateStoreReturnTx(ctx context.Context, tx pgx.Tx, id, outletID, actor string, in StoreReturnInput) error {
	if e := validateStoreReturnInput(in); e != nil {
		return e
	}
	q, e := lockOwnStoreReturn(ctx, tx, id, outletID)
	if e != nil {
		return e
	}
	if q.status != "draft" {
		return errRequisitionDenied(q.status)
	}
	if e := checkVariantsExist(ctx, tx, storeReturnRefs(in.Lines)); e != nil {
		return e
	}
	if e := requireActiveWarehouse(ctx, tx, in.WarehouseID); e != nil {
		return e
	}
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET warehouse_id=$2, note=$3, updated_at=now() WHERE id=$1`,
		id, in.WarehouseID, nullStr(strings.TrimSpace(in.Note))); e != nil {
		return e
	}
	if _, e := tx.Exec(ctx, `DELETE FROM store_return_lines WHERE return_id=$1`, id); e != nil {
		return e
	}
	if e := insertStoreReturnLines(ctx, tx, id, in.Lines); e != nil {
		return e
	}
	return insertDocEvent(ctx, tx, docTypeStoreReturn, id, "updated", actor, "", nil)
}

// SubmitStoreReturnTx sends a draft to its approver. It moves no stock.
func (r *Repo) SubmitStoreReturnTx(ctx context.Context, tx pgx.Tx, id, outletID, actor string) error {
	q, e := lockOwnStoreReturn(ctx, tx, id, outletID)
	if e != nil {
		return e
	}
	to, e := storeReturnTransition(q.status, "submit")
	if e != nil {
		return e
	}
	lines, e := storeReturnLines(ctx, tx, id)
	if e != nil {
		return e
	}
	refs := make([]variantRef, len(lines))
	for i, l := range lines {
		refs[i] = variantRef{l.pid, l.size}
	}
	if e := checkVariantsExist(ctx, tx, refs); e != nil {
		return e
	}
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, submitted_at=now(), submitted_by=$3, updated_at=now() WHERE id=$1`,
		id, to, nullUUID(actor)); e != nil {
		return e
	}
	return insertDocEvent(ctx, tx, docTypeStoreReturn, id, "submitted", actor, "", nil)
}

// decideStoreReturn is the shared body of an approval and a rejection: eligibility first (so a
// refused caller learns nothing about the Retur's state), then the transition, then four-eyes.
// It returns the status the action leads to.
func decideStoreReturn(ctx context.Context, tx pgx.Tx, id, actor, action string) (string, error) {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return "", e
	}
	if e := requireApprover(ctx, tx, actor, q.outletID); e != nil {
		return "", e
	}
	to, e := storeReturnTransition(q.status, action)
	if e != nil {
		return "", e
	}
	touched, e := touchedBy(ctx, tx, DocRef{Type: docTypeStoreReturn, ID: id}, actor)
	if e != nil {
		return "", e
	}
	if touched {
		return "", ErrApprovalSelf
	}
	return to, nil
}

// ApproveStoreReturnTx approves a submitted Retur. Approval is always required: it never reads
// inventory_approval_required.
func (r *Repo) ApproveStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor, note string) error {
	to, e := decideStoreReturn(ctx, tx, id, actor, "approve")
	if e != nil {
		return e
	}
	note = strings.TrimSpace(note)
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4, updated_at=now() WHERE id=$1`,
		id, to, nullUUID(actor), nullStr(note)); e != nil {
		return e
	}
	return insertDocEvent(ctx, tx, docTypeStoreReturn, id, "approved", actor, note, nil)
}

// RejectStoreReturnTx declines a submitted Retur; the note is required.
func (r *Repo) RejectStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor, note string) error {
	to, e := decideStoreReturn(ctx, tx, id, actor, "reject")
	if e != nil {
		return e
	}
	note = strings.TrimSpace(note)
	if note == "" {
		return errStoreReturnRejected("Catatan penolakan wajib diisi.")
	}
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4, updated_at=now() WHERE id=$1`,
		id, to, nullUUID(actor), note); e != nil {
		return e
	}
	return insertDocEvent(ctx, tx, docTypeStoreReturn, id, "rejected", actor, note, nil)
}

// CancelStoreReturnTx withdraws a Retur before it is sent: only its creator, on its outlet. The
// sent branch (an approver, with the outlet stock returned) is added with the send.
func (r *Repo) CancelStoreReturnTx(ctx context.Context, tx pgx.Tx, id, viewerOutlet, actor, note string) error {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return e
	}
	if q.status == "sent" {
		return errRequisitionDenied(q.status)
	}
	if !sameUUID(q.createdBy, actor) || viewerOutlet == "" || !sameUUID(q.outletID, viewerOutlet) {
		return apperr.New(apperr.Forbidden, "tidak berwenang")
	}
	to, e := storeReturnTransition(q.status, "cancel")
	if e != nil {
		return e
	}
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, cancelled_by=$3, cancelled_at=now(), updated_at=now() WHERE id=$1`,
		id, to, nullUUID(actor)); e != nil {
		return e
	}
	return insertDocEvent(ctx, tx, docTypeStoreReturn, id, "cancelled", actor, note, nil)
}
