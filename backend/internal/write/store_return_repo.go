package write

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
)

// Database side of the Retur ke Gudang state machine (logic: store_return.go). Every method
// runs inside the caller's transaction (an idempotency receipt claim) and writes one
// inventory_doc_events row per state change. The draft, submit, approve, reject and pre-send
// cancel methods here move no stock; send and cancel-after-send move the outlet stock through the
// transfer writers; the warehouse check-in is a later file.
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

// StoreReturnCaps are the caller's token permissions that the send and cancel routes cannot gate
// themselves (the creator and the approver share a route): request_stock for the creator path,
// manage_inventory for the approver path, as on the approve and reject routes.
type StoreReturnCaps struct{ RequestStock, ManageInventory bool }

func errNotAuthorised() error { return apperr.New(apperr.Forbidden, "tidak berwenang") }

// CancelStoreReturnTx withdraws a Retur. Before it is sent only its creator, on its outlet, may;
// once sent an approver covering the outlet may, and the outlet stock goes back (see
// cancelSentStoreReturn).
func (r *Repo) CancelStoreReturnTx(ctx context.Context, tx pgx.Tx, id, viewerOutlet, actor, note string, caps StoreReturnCaps) error {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return e
	}
	if q.status == "sent" {
		return r.cancelSentStoreReturn(ctx, tx, id, q, actor, note, caps)
	}
	if !caps.RequestStock || !sameUUID(q.createdBy, actor) || viewerOutlet == "" || !sameUUID(q.outletID, viewerOutlet) {
		return errNotAuthorised()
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

// cancelSentStoreReturn withdraws a sent Retur before the warehouse checked it in. Approver only
// (eligibility before state, so a refused caller cannot probe the status). The Retur row and its
// event are written first; the transfer cancel is last: it puts the outlet stock back
// (transfer_cancel ledger rows) and bumps the stock sequence. It goes through the transfer's
// own cancel with viaReturn=true, so the generic-cancel refusal does not apply.
func (r *Repo) cancelSentStoreReturn(ctx context.Context, tx pgx.Tx, id string, q storeReturnRow, actor, note string, caps StoreReturnCaps) error {
	if !caps.ManageInventory {
		return errNotAuthorised()
	}
	if e := requireApprover(ctx, tx, actor, q.outletID); e != nil {
		return e
	}
	to, e := storeReturnTransition(q.status, "cancel")
	if e != nil {
		return e
	}
	if q.transferID == nil {
		return errors.New("store return is sent but has no transfer")
	}
	// A plain read (cancelTransfer locks next): an old backend may have received it meanwhile.
	var tstatus string
	if e := tx.QueryRow(ctx, `SELECT status FROM transfers WHERE id=$1`, *q.transferID).Scan(&tstatus); e != nil {
		return e
	}
	if tstatus != "in_transit" {
		return apperr.Wrap(apperr.Conflict,
			fmt.Errorf("Transfer retur ini sudah tidak dalam perjalanan (status '%s'); periksa di Transfer.", tstatus))
	}
	note = strings.TrimSpace(note)
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, cancelled_by=$3, cancelled_at=now(),
		        decision_note=COALESCE(NULLIF(btrim($4),''), decision_note), updated_at=now() WHERE id=$1`,
		id, to, nullUUID(actor), note); e != nil {
		return e
	}
	if e := insertDocEvent(ctx, tx, docTypeStoreReturn, id, "cancelled", actor, note,
		map[string]any{"transferId": *q.transferID}); e != nil {
		return e
	}
	return r.cancelTransfer(ctx, tx, *q.transferID, actor, true)
}

// msgReturnShort is the refusal of a send when the outlet no longer holds a line's quantity.
const msgReturnShort = "Stok outlet tidak cukup untuk retur: %s %s tinggal %d, diretur %d. Tidak ada stok yang dipindahkan."

// SendStoreReturnTx sends an approved Retur: it creates the outlet -> warehouse transfer and
// sends it in this one transaction (guarded deduct, surat jalan, transfer_out ledger and ERP
// outbox rows). The creator on the Retur's outlet (request_stock), or an approver (manage_inventory and the approver rule), may send. Any error rolls the
// whole keyed transaction back, so a refused send leaves nothing behind.
//
// Order: the Retur row lock, eligibility, state, a per-line stock pre-check that names the SKU
// (the transfer's guarded deduct stays the authority), the transfer draft, the Retur row and its
// event, and LAST the transfer send, whose own stock-sequence bump is the final stock work.
func (r *Repo) SendStoreReturnTx(ctx context.Context, tx pgx.Tx, id, viewerOutlet, actor string, caps StoreReturnCaps) (string, error) {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return "", e
	}
	if !(caps.RequestStock && sameUUID(actor, q.createdBy) && viewerOutlet != "" && sameUUID(viewerOutlet, q.outletID)) {
		if !caps.ManageInventory {
			return "", errNotAuthorised()
		}
		if e := requireApprover(ctx, tx, actor, q.outletID); e != nil {
			return "", e
		}
	}
	to, e := storeReturnTransition(q.status, "send")
	if e != nil {
		return "", e
	}
	lines, e := storeReturnLines(ctx, tx, id)
	if e != nil {
		return "", e
	}
	for _, l := range lines {
		live, e := liveLocationStock(ctx, tx, "outlet", q.outletID, l.pid, l.size)
		if e != nil {
			return "", e
		}
		if live < l.qty {
			return "", errStoreReturnRejected(msgReturnShort, l.productName, l.size, live, l.qty)
		}
	}
	if e := requireActiveWarehouse(ctx, tx, q.warehouseID); e != nil {
		if _, refused := apperr.CodeOf(e); refused {
			return "", apperr.Wrap(apperr.Conflict, errors.New("Gudang tujuan tidak ditemukan atau tidak aktif."))
		}
		return "", e
	}
	items := make([]TransferItemInput, len(lines))
	for i, l := range lines {
		items[i] = TransferItemInput{ProductID: l.pid, VariantSize: l.size, Qty: l.qty}
	}
	tid, e := createTransferTx(ctx, tx, actor, TransferCreate{
		Source: TransferLoc{Kind: "outlet", ID: q.outletID},
		Dest:   TransferLoc{Kind: "warehouse", ID: q.warehouseID},
		Note:   "Retur ke Gudang " + q.number,
		Items:  items,
	})
	if e != nil {
		return "", e
	}
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status=$2, transfer_id=$3, sent_by=$4, sent_at=now(), updated_at=now() WHERE id=$1`,
		id, to, tid, nullUUID(actor)); e != nil {
		return "", e
	}
	if e := insertDocEvent(ctx, tx, docTypeStoreReturn, id, "sent", actor, "", map[string]any{"transferId": tid}); e != nil {
		return "", e
	}
	return tid, r.sendTransfer(ctx, tx, tid, actor)
}
