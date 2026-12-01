package write

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
)

// Stok Masuk/Keluar draft lifecycle: create, update, cancel (submit and post: stockio_post.go). This
// file owns no stock SQL, so it never names the
// outlet stock table.

var ErrStockIOState = apperr.New(apperr.Conflict, "status dokumen tidak mengizinkan aksi ini")

type stockIODoc struct {
	id, number, status, outletID, createdBy, submittedBy string
	// TransactionDate is the outlet-local YYYY-MM-DD day; SubmittedAt is zero for a draft.
	TransactionDate string
	Backdated       bool
	SubmittedAt     time.Time
}

type stockIOLine struct {
	id, productID, variantSize, direction, reasonCode string
	qty, position                                     int
}

// lockStockIO row-locks the document. A non-uuid or missing id is ErrNotFound.
func lockStockIO(ctx context.Context, t pgx.Tx, id string) (stockIODoc, error) {
	d := stockIODoc{id: id}
	if !isUUID(id) {
		return d, ErrNotFound
	}
	var submittedAt *time.Time
	err := t.QueryRow(ctx,
		`SELECT number, status, outlet_id::text, created_by::text, COALESCE(submitted_by::text,''),
		        transaction_date::text, backdated, submitted_at
		   FROM stock_io_documents WHERE id=$1 FOR UPDATE`, id).
		Scan(&d.number, &d.status, &d.outletID, &d.createdBy, &d.submittedBy,
			&d.TransactionDate, &d.Backdated, &submittedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, ErrNotFound
	}
	if submittedAt != nil {
		d.SubmittedAt = *submittedAt
	}
	return d, err
}

// lockOwnStockIO is lockStockIO that treats another outlet's document as missing.
func lockOwnStockIO(ctx context.Context, t pgx.Tx, id, outletID string) (stockIODoc, error) {
	d, err := lockStockIO(ctx, t, id)
	if err != nil {
		return d, err
	}
	if !strings.EqualFold(d.outletID, outletID) {
		return stockIODoc{}, ErrNotFound
	}
	return d, nil
}

// stockIOLines returns the document lines in position order.
func stockIOLines(ctx context.Context, t pgx.Tx, id string) ([]stockIOLine, error) {
	rows, err := t.Query(ctx,
		`SELECT id::text, product_id::text, variant_size, direction, reason_code, qty, position
		   FROM stock_io_lines WHERE document_id=$1 ORDER BY position`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []stockIOLine
	for rows.Next() {
		var l stockIOLine
		if err := rows.Scan(&l.id, &l.productID, &l.variantSize, &l.direction, &l.reasonCode, &l.qty, &l.position); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// checkStockIOInput validates the input and that every (product, size) exists.
func checkStockIOInput(ctx context.Context, t pgx.Tx, in StockIOInput) error {
	if err := validateStockIOInput(in); err != nil {
		return apperr.Wrap(apperr.Rejected, err)
	}
	refs := make([]variantRef, len(in.Lines))
	for i, l := range in.Lines {
		refs[i] = variantRef{l.ProductID, strings.TrimSpace(l.VariantSize)}
	}
	return checkVariantsExist(ctx, t, refs)
}

// checkStockIOTxDate resolves the document date (requested, else fallback, else today in the
// outlet zone) and checks the window and the count floor. A refusal is apperr.Rejected (400).
func checkStockIOTxDate(ctx context.Context, t pgx.Tx, outletID, requested, fallback string) (string, error) {
	zone, err := outletStockIOZone(ctx, t, outletID)
	if err != nil {
		return "", err
	}
	today := stockIOToday(zone, time.Now())
	txDate := requested
	if txDate == "" {
		txDate = fallback
	}
	if txDate == "" {
		txDate = today
	}
	floor, err := stockIODateFloor(ctx, t, outletID, zone)
	if err != nil {
		return "", err
	}
	if err := checkStockIODate(txDate, today, floor); err != nil {
		return "", err
	}
	return txDate, nil
}

func insertStockIOLines(ctx context.Context, t pgx.Tx, id string, in StockIOInput) error {
	for i, l := range in.Lines {
		if _, err := t.Exec(ctx,
			`INSERT INTO stock_io_lines (document_id, position, product_id, variant_size, direction, qty, reason_code, note)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
			id, i+1, l.ProductID, strings.TrimSpace(l.VariantSize), l.Direction, l.Qty, l.ReasonCode,
			nullStr(strings.TrimSpace(l.Note))); err != nil {
			return err
		}
	}
	return nil
}

// CreateStockIOTx creates a numbered draft in the outlet and returns its id.
func (r *Repo) CreateStockIOTx(ctx context.Context, t pgx.Tx, outletID, actor string, in StockIOInput) (string, error) {
	if err := checkStockIOInput(ctx, t, in); err != nil {
		return "", err
	}
	txDate, err := checkStockIOTxDate(ctx, t, outletID, in.TransactionDate, "")
	if err != nil {
		return "", err
	}
	number, err := nextDocNo(ctx, t, "SMK", time.Now().Year())
	if err != nil {
		return "", err
	}
	var id string
	if err := t.QueryRow(ctx,
		`INSERT INTO stock_io_documents (number, outlet_id, note, created_by, transaction_date) VALUES ($1,$2,$3,$4,$5::date) RETURNING id::text`,
		number, outletID, nullStr(strings.TrimSpace(in.Note)), actor, txDate).Scan(&id); err != nil {
		return "", err
	}
	if err := insertStockIOLines(ctx, t, id, in); err != nil {
		return "", err
	}
	if err := insertDocEvent(ctx, t, docTypeStockIO, id, "created", actor, "", map[string]any{"number": number}); err != nil {
		return "", err
	}
	return id, nil
}

// UpdateStockIOTx replaces the note, date and lines of a draft of this outlet. An omitted date keeps the stored one.
func (r *Repo) UpdateStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor string, in StockIOInput) error {
	d, err := lockOwnStockIO(ctx, t, id, outletID)
	if err != nil {
		return err
	}
	if d.status != "draft" {
		return ErrStockIOState
	}
	if err := checkStockIOInput(ctx, t, in); err != nil {
		return err
	}
	txDate, err := checkStockIOTxDate(ctx, t, outletID, in.TransactionDate, d.TransactionDate)
	if err != nil {
		return err
	}
	if _, err := t.Exec(ctx, `DELETE FROM stock_io_lines WHERE document_id=$1`, id); err != nil {
		return err
	}
	if err := insertStockIOLines(ctx, t, id, in); err != nil {
		return err
	}
	if _, err := t.Exec(ctx,
		`UPDATE stock_io_documents SET note=$2, transaction_date=$3::date, updated_at=now() WHERE id=$1`,
		id, nullStr(strings.TrimSpace(in.Note)), txDate); err != nil {
		return err
	}
	return insertDocEvent(ctx, t, docTypeStockIO, id, "updated", actor, "", nil)
}

// CancelStockIOTx cancels a draft (any caller of the outlet) or a pending document (its submitter
// only).
func (r *Repo) CancelStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor, note string) error {
	if err := checkStockIONote(note); err != nil {
		return err
	}
	d, err := lockOwnStockIO(ctx, t, id, outletID)
	if err != nil {
		return err
	}
	switch d.status {
	case "draft":
	case "pending_approval":
		if !strings.EqualFold(d.submittedBy, actor) {
			return apperr.New(apperr.Forbidden, "hanya pengaju yang dapat membatalkan dokumen ini")
		}
	default:
		return ErrStockIOState
	}
	if _, err := t.Exec(ctx,
		`UPDATE stock_io_documents SET status='cancelled', cancelled_by=$2, cancelled_at=now(), updated_at=now() WHERE id=$1`,
		id, actor); err != nil {
		return err
	}
	return insertDocEvent(ctx, t, docTypeStockIO, id, "cancelled", actor, note, nil)
}
