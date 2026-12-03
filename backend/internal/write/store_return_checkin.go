package write

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/coverage"
)

// Warehouse check-in of a Retur ke Gudang (spec section 5.1 and 5.2): the warehouse counts what
// arrived as Baik (good), Rusak (damaged) and Hilang (missing). Baik + Rusak are credited to the
// warehouse by the transfer's own receive, Rusak is written off right after, Hilang is never
// credited and stays the transfer's shortfall.

const (
	msgCheckInRole = "Hanya admin atau Manajer Semua Outlet yang bisa menerima retur."
	msgCheckInSelf = "Pembuat, penyetuju atau pengirim retur tidak boleh menerima retur ini."
	// missingReturnReason is the transfer's discrepancy reason when any unit is Hilang.
	missingReturnReason = "Hilang (retur)"
)

var errCheckInSelf = apperr.Wrap(apperr.Conflict, errors.New(msgCheckInSelf))

// requireCheckInRole: admin, or a manager covering every outlet. Read with coverage.Load inside the
// transaction, never from the token, so a revoked "Semua Outlet" is refused at apply time.
func requireCheckInRole(ctx context.Context, tx pgx.Tx, userID string) error {
	role, _, cov, err := coverage.Load(ctx, tx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.New(apperr.Forbidden, msgCheckInRole)
	}
	if err != nil {
		return err
	}
	if role == "admin" || (role == "manager" && cov.All) {
		return nil
	}
	return apperr.New(apperr.Forbidden, msgCheckInRole)
}

// storeReturnParticipant reports whether actor created, submitted, decided or sent the Retur, or
// logged any of those events on it: the four-eyes rule of the check-in.
func storeReturnParticipant(ctx context.Context, tx pgx.Tx, id, actor string) (bool, error) {
	var took bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM store_returns WHERE id=$1
		                AND (created_by=$2::uuid OR submitted_by=$2::uuid OR decided_by=$2::uuid OR sent_by=$2::uuid))
		    OR EXISTS (SELECT 1 FROM inventory_doc_events
		                WHERE doc_type=$3 AND doc_id=$1 AND actor_id=$2::uuid
		                  AND action IN ('created','updated','submitted','approved','sent'))`,
		id, actor, docTypeStoreReturn).Scan(&took)
	return took, err
}

// CheckInStoreReturnTx records the warehouse's count of a sent Retur in the caller's transaction.
//
// Order (binding): the Retur row lock; eligibility (403, before any state is revealed); the
// sent-only state guard (409; it also makes a second check-in with a different key refuse, so
// Rusak can never be written off twice); four-eyes (409); the transfer must still be in transit;
// the count must add up per line; then the Retur rows and event, the transfer's own receive
// (transfer_in of Baik + Rusak, tanda terima) and last the Rusak write-off. The destination is a
// warehouse, so neither ledger step bumps a stock sequence.
func (r *Repo) CheckInStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor string, in StoreReturnCheckIn) error {
	q, e := lockStoreReturn(ctx, tx, id)
	if e != nil {
		return e
	}
	if e := requireCheckInRole(ctx, tx, actor); e != nil {
		return e
	}
	if _, e := storeReturnTransition(q.status, "check_in"); e != nil {
		return e
	}
	if took, e := storeReturnParticipant(ctx, tx, id, actor); e != nil {
		return e
	} else if took {
		return errCheckInSelf
	}
	if q.transferID == nil {
		return errors.New("store return is sent but has no transfer")
	}
	// A plain read (receiveTransferTx locks the transfer next): an old backend may have received it.
	var tstatus string
	if e := tx.QueryRow(ctx, `SELECT status FROM transfers WHERE id=$1`, *q.transferID).Scan(&tstatus); e != nil {
		return e
	}
	if tstatus != "in_transit" {
		return apperr.Wrap(apperr.Conflict,
			fmt.Errorf("Transfer retur ini sudah tidak dalam perjalanan (status '%s'); periksa di Transfer.", tstatus))
	}
	lines, e := storeReturnLines(ctx, tx, id)
	if e != nil {
		return e
	}
	qty, e := resolveCheckIn(lines, in)
	if e != nil {
		return e
	}
	var sumGood, sumDamaged, sumMissing int
	items := make([]TransferReceiveItem, len(lines))
	var writeOffs []returnWriteOff
	for i, l := range lines {
		c := qty[l.id]
		if _, e := tx.Exec(ctx,
			`UPDATE store_return_lines SET good_qty=$2, damaged_qty=$3, missing_qty=$4 WHERE id=$1`,
			l.id, c.good, c.damaged, c.missing); e != nil {
			return e
		}
		sumGood, sumDamaged, sumMissing = sumGood+c.good, sumDamaged+c.damaged, sumMissing+c.missing
		items[i] = TransferReceiveItem{ProductID: l.pid, VariantSize: l.size, ReceivedQty: c.good + c.damaged}
		if c.damaged > 0 {
			writeOffs = append(writeOffs, returnWriteOff{lineID: l.id, pid: l.pid, size: l.size, qty: c.damaged})
		}
	}
	note := strings.TrimSpace(in.Note)
	if _, e := tx.Exec(ctx,
		`UPDATE store_returns SET status='checked_in', checked_in_by=$2, checked_in_at=now(), check_in_note=$3, updated_at=now() WHERE id=$1`,
		id, nullUUID(actor), nullStr(note)); e != nil {
		return e
	}
	if e := insertDocEvent(ctx, tx, docTypeStoreReturn, id, "checked_in", actor, note,
		map[string]any{"good": sumGood, "damaged": sumDamaged, "missing": sumMissing}); e != nil {
		return e
	}
	reason := ""
	if sumMissing > 0 {
		reason = missingReturnReason
	}
	if e := receiveTransferTx(ctx, tx, *q.transferID, TransferReceive{Items: items, DiscrepancyReason: reason},
		ReceiveMeta{ReceivedBy: actor, ReceivedVia: "backoffice", viaReturn: true}); e != nil {
		return e
	}
	var tt string
	if e := tx.QueryRow(ctx, `SELECT COALESCE(tanda_terima_no,'') FROM transfers WHERE id=$1`, *q.transferID).Scan(&tt); e != nil {
		return e
	}
	return writeOffReturnDamaged(ctx, tx, q.warehouseID, id, *q.transferID, tt, actor, writeOffs)
}
