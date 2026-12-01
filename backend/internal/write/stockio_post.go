package write

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/ledger"
)

// Stok Masuk/Keluar submit, approve, reject and the post. Like stockio.go, this file owns no stock
// SQL: the stock write is addOutletStock (warehouse.go) and the ledger/outbox write is
// ledger.RecordDeltas.

// checkStockIONote caps a cancel / decision note at maxStockIONoteLen characters (runes).
func checkStockIONote(note string) error {
	if utf8.RuneCountInString(note) > maxStockIONoteLen {
		return apperr.New(apperr.Rejected, "catatan terlalu panjang")
	}
	return nil
}

// stockIOLinesChecked loads the lines (at least one) and re-checks that every variant still
// exists, so a vanished variant is a clean refusal instead of a foreign-key error mid-post.
func stockIOLinesChecked(ctx context.Context, t pgx.Tx, id string) ([]stockIOLine, error) {
	lines, err := stockIOLines(ctx, t, id)
	if err != nil {
		return nil, err
	}
	if len(lines) == 0 {
		return nil, apperr.New(apperr.Rejected, "dokumen wajib berisi minimal 1 baris")
	}
	refs := make([]variantRef, len(lines))
	for i, l := range lines {
		refs[i] = variantRef{l.productID, l.variantSize}
	}
	if err := checkVariantsExist(ctx, t, refs); err != nil {
		return nil, err
	}
	return lines, nil
}

// stockIOKindCounts is the {receipt, adjust, writeOff} line count of an 'applied' event.
func stockIOKindCounts(lines []stockIOLine) (map[string]any, error) {
	c := map[ledger.Kind]int{}
	for _, l := range lines {
		k, _, err := StockIOKind(l.direction, l.reasonCode)
		if err != nil {
			return nil, err
		}
		c[k]++
	}
	return map[string]any{"receipt": c[ledger.KindReceipt], "adjust": c[ledger.KindAdjust], "writeOff": c[ledger.KindWriteOff]}, nil
}

// applyStockIO writes the 'applied' event, then posts. The status UPDATE and the earlier events
// were written by the caller BEFORE this, as the post must be the last thing in the transaction.
func applyStockIO(ctx context.Context, t pgx.Tx, doc stockIODoc, lines []stockIOLine, actor string, occurredAt time.Time) error {
	counts, err := stockIOKindCounts(lines)
	if err != nil {
		return err
	}
	if err := insertDocEvent(ctx, t, docTypeStockIO, doc.id, "applied", actor, "", counts); err != nil {
		return err
	}
	return postStockIO(ctx, t, doc, lines, doc.submittedBy, occurredAt)
}

// SubmitStockIOTx sends a draft (Kirim). The date is re-checked against the day of submission
// (window and count floor); a refusal leaves the draft untouched. A document dated before today is
// backdated and always waits as pending_approval; otherwise, with approval off or only free
// reasons, it posts at once.
func (r *Repo) SubmitStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor string) error {
	d, err := lockOwnStockIO(ctx, t, id, outletID)
	if err != nil {
		return err
	}
	if d.status != "draft" {
		return ErrStockIOState
	}
	lines, err := stockIOLinesChecked(ctx, t, id)
	if err != nil {
		return err
	}
	on, err := approvalRequiredOn(ctx, t)
	if err != nil {
		return err
	}
	codes := make([]string, len(lines))
	for i, l := range lines {
		codes[i] = l.reasonCode
	}
	now := time.Now()
	zone, err := outletStockIOZone(ctx, t, outletID)
	if err != nil {
		return err
	}
	today := stockIOToday(zone, now)
	floor, err := stockIODateFloor(ctx, t, outletID, zone)
	if err != nil {
		return err
	}
	if err := checkStockIODate(d.TransactionDate, today, floor); err != nil {
		return err
	}
	backdated := d.TransactionDate < today
	status, postedAt := "posted", any(now)
	if stockIONeedsApproval(on, codes, backdated) {
		status, postedAt = "pending_approval", nil
	}
	if _, err := t.Exec(ctx,
		`UPDATE stock_io_documents SET status=$2, submitted_by=$3, submitted_at=$4, posted_at=$5, backdated=$6, updated_at=$4 WHERE id=$1`,
		id, status, actor, now, postedAt, backdated); err != nil {
		return err
	}
	if err := insertDocEvent(ctx, t, docTypeStockIO, id, "submitted", actor, "", nil); err != nil {
		return err
	}
	if status == "pending_approval" {
		return nil
	}
	d.status, d.submittedBy = status, actor
	return applyStockIO(ctx, t, d, lines, actor, now)
}

// ApproveStockIOTx approves a pending document and posts it, attributed to the submitter.
func (r *Repo) ApproveStockIOTx(ctx context.Context, t pgx.Tx, id, approverID, note string) error {
	if err := checkStockIONote(note); err != nil {
		return err
	}
	d, err := lockStockIO(ctx, t, id)
	if err != nil {
		return err
	}
	if err := requireApprover(ctx, t, approverID, d.outletID); err != nil {
		return err
	}
	if d.status != "pending_approval" {
		return ErrApprovalNotPending
	}
	if took, err := touchedBy(ctx, t, DocRef{Type: docTypeStockIO, ID: id}, approverID); err != nil {
		return err
	} else if took {
		return ErrApprovalSelf
	}
	lines, err := stockIOLinesChecked(ctx, t, id)
	if err != nil {
		return err
	}
	now := time.Now()
	occurredAt := now
	if d.Backdated {
		if occurredAt, err = stockIOApproveOccurredAt(ctx, t, d); err != nil {
			return err
		}
	}
	if _, err := t.Exec(ctx,
		`UPDATE stock_io_documents SET status='posted', decided_by=$2, decided_at=$3, decision_note=$4, posted_at=$3, updated_at=$3 WHERE id=$1`,
		id, approverID, now, nullStr(strings.TrimSpace(note))); err != nil {
		return err
	}
	if err := insertDocEvent(ctx, t, docTypeStockIO, id, "approved", approverID, note, nil); err != nil {
		return err
	}
	d.status = "posted"
	return applyStockIO(ctx, t, d, lines, approverID, occurredAt)
}

// stockIOApproveOccurredAt re-checks the count floor of a backdated document at approval (a count
// completed since the submit refuses it with a 409) and returns its occurred_at.
func stockIOApproveOccurredAt(ctx context.Context, t pgx.Tx, d stockIODoc) (time.Time, error) {
	zone, err := outletStockIOZone(ctx, t, d.outletID)
	if err != nil {
		return time.Time{}, err
	}
	floor, err := stockIODateFloor(ctx, t, d.outletID, zone)
	if err != nil {
		return time.Time{}, err
	}
	if floor != "" && d.TransactionDate <= floor {
		f, ok := parseStockIODay(floor)
		if !ok {
			return time.Time{}, fmt.Errorf("stockio: malformed floor %q", floor)
		}
		return time.Time{}, apperr.New(apperr.Conflict, stockIOFloorMessage(f))
	}
	return stockIOOccurredAt(d.TransactionDate, d.SubmittedAt, zone)
}

// RejectStockIOTx rejects a pending document (terminal; the requester raises a new one). A note
// is required and the submitter cannot reject their own document (they cancel it).
func (r *Repo) RejectStockIOTx(ctx context.Context, t pgx.Tx, id, approverID, note string) error {
	note = strings.TrimSpace(note)
	if note == "" {
		return apperr.New(apperr.Rejected, "catatan penolakan wajib diisi")
	}
	if err := checkStockIONote(note); err != nil {
		return err
	}
	d, err := lockStockIO(ctx, t, id)
	if err != nil {
		return err
	}
	if err := requireApprover(ctx, t, approverID, d.outletID); err != nil {
		return err
	}
	if d.status != "pending_approval" {
		return ErrApprovalNotPending
	}
	if strings.EqualFold(d.submittedBy, approverID) {
		return apperr.New(apperr.Conflict, "pengaju tidak dapat menolak dokumennya sendiri; gunakan batalkan")
	}
	if _, err := t.Exec(ctx,
		`UPDATE stock_io_documents SET status='rejected', decided_by=$2, decided_at=now(), decision_note=$3, updated_at=now() WHERE id=$1`,
		id, approverID, note); err != nil {
		return err
	}
	return insertDocEvent(ctx, t, docTypeStockIO, id, "rejected", approverID, note, nil)
}

// postStockIO writes the stock, the stock ledger and the ERP outbox of a document, all inside the
// caller's transaction and inside stockOutletWork (content version and BumpStockSeq come last).
// Order matters for the ledger chain: every touched row is locked first, in (product, size) order;
// then per kind (receipt, adjust, write_off) that kind's deltas are applied and IMMEDIATELY
// recorded, because RecordDeltas back-computes qty_before/after from the live stock.
// occurredAt is the one occurred_at of every row (the posting time, or the transaction date for a
// backdated document); actor is the submitter.
func postStockIO(ctx context.Context, t pgx.Tx, doc stockIODoc, lines []stockIOLine, actor string, occurredAt time.Time) error {
	return stockOutletWork(ctx, t, doc.outletID, func(t pgx.Tx) error {
		locks := make([]StockDelta, len(lines))
		for i, l := range lines {
			locks[i] = StockDelta{ProductID: l.productID, VariantSize: l.variantSize}
		}
		if err := addOutletStock(ctx, t, doc.outletID, locks); err != nil {
			return err
		}
		for _, kind := range []ledger.Kind{ledger.KindReceipt, ledger.KindAdjust, ledger.KindWriteOff} {
			if err := postStockIOKind(ctx, t, doc, lines, kind, actor, occurredAt); err != nil {
				return err
			}
		}
		return nil
	})
}

// postStockIOKind applies one kind's deltas (position order) and records that kind's document.
func postStockIOKind(ctx context.Context, t pgx.Tx, doc stockIODoc, lines []stockIOLine, kind ledger.Kind, actor string, occurredAt time.Time) error {
	var deltas []StockDelta
	var ll []ledger.Line
	for _, l := range lines {
		k, sign, err := StockIOKind(l.direction, l.reasonCode)
		if err != nil {
			return err
		}
		if k != kind {
			continue
		}
		deltas = append(deltas, StockDelta{ProductID: l.productID, VariantSize: l.variantSize, Qty: sign * l.qty})
		ll = append(ll, ledger.Line{
			ProductID: l.productID, VariantSize: l.variantSize, Qty: sign * l.qty,
			RefLine: l.id, DedupeKey: "stockio:" + doc.id + ":" + l.id,
		})
	}
	if len(deltas) == 0 {
		return nil
	}
	if err := addOutletStock(ctx, t, doc.outletID, deltas); err != nil {
		return err
	}
	_, err := ledger.RecordDeltas(ctx, t, ledger.Document{
		Key: "stockio:" + doc.id + ":" + string(kind), Kind: kind,
		LocationType: ledger.LocOutlet, LocationID: doc.outletID,
		RefType: "stock_io", RefID: doc.id, RefNumber: doc.number, Actor: actor,
		OccurredAt: occurredAt, Lines: ll,
	})
	return err
}
