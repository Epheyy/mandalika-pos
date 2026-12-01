package write

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/bizday"
)

// Stok Masuk/Keluar backdating rules (phase 2). Dates are outlet-local YYYY-MM-DD days.

// stockIOBackdateDays is how many days back a document may be dated (today-7 is allowed).
const stockIOBackdateDays = 7

const stockIODayLayout = "2006-01-02"

// stockIOToday is the YYYY-MM-DD day of now in the outlet zone.
func stockIOToday(zone *time.Location, now time.Time) string {
	return now.In(zone).Format(stockIODayLayout)
}

func parseStockIODay(s string) (time.Time, bool) {
	t, err := time.Parse(stockIODayLayout, s)
	if err != nil || t.Format(stockIODayLayout) != s {
		return time.Time{}, false
	}
	return t, true
}

// checkStockIODate validates a transaction date: format, then not in the future, then within
// the backdate window, then (backdated dates only) strictly after the count floor day.
// floor == "" means no floor. A malformed today or non-empty floor is an internal error
// (uncoded, so the handler answers 500). Every user-facing refusal is apperr.Rejected (400).
func checkStockIODate(txDate, today, floor string) error {
	d, ok := parseStockIODay(txDate)
	if !ok {
		return apperr.Wrap(apperr.Rejected, errors.New("format tanggal transaksi harus YYYY-MM-DD"))
	}
	t, ok := parseStockIODay(today)
	if !ok {
		// a server-side bug, not a client error: callers must answer 500
		return fmt.Errorf("stockio: malformed today %q", today)
	}
	if d.After(t) {
		return apperr.Wrap(apperr.Rejected, errors.New("tanggal transaksi tidak boleh di masa depan"))
	}
	if d.Before(t.AddDate(0, 0, -stockIOBackdateDays)) {
		return apperr.Wrap(apperr.Rejected, errors.New("tanggal transaksi paling lama 7 hari yang lalu"))
	}
	if floor != "" && txDate < today {
		f, ok := parseStockIODay(floor)
		if !ok {
			// fail closed: a non-empty floor that cannot be read must not let the date through
			return fmt.Errorf("stockio: malformed floor %q", floor)
		}
		if !d.After(f) {
			return apperr.Wrap(apperr.Rejected, errors.New(stockIOFloorMessage(f)))
		}
	}
	return nil
}

// stockIOFloorMessage is the user message of a count-floor refusal; f is the floor day.
func stockIOFloorMessage(f time.Time) string {
	return "tanggal transaksi harus setelah stok opname terakhir outlet ini (" + f.Format("02/01/2006") + ")"
}

// stockIOOccurredAt is txDate at the wall-clock time (h:m:s) of submittedAt in zone.
func stockIOOccurredAt(txDate string, submittedAt time.Time, zone *time.Location) (time.Time, error) {
	d, ok := parseStockIODay(txDate)
	if !ok {
		return time.Time{}, errors.New("format tanggal transaksi harus YYYY-MM-DD")
	}
	h, m, s := submittedAt.In(zone).Clock()
	return time.Date(d.Year(), d.Month(), d.Day(), h, m, s, 0, zone), nil
}

// outletStockIOZone is the outlet's zone; a missing or unknown timezone is the default (WIB).
func outletStockIOZone(ctx context.Context, q pgx.Tx, outletID string) (*time.Location, error) {
	var tz string
	if err := q.QueryRow(ctx, `SELECT COALESCE(timezone,'') FROM outlets WHERE id=$1`, outletID).Scan(&tz); err != nil {
		return nil, err
	}
	return bizday.Zone(tz), nil
}

// stockIODateFloor is the latest day (in zone) of this outlet's last completed stock count and
// the start of any open one (in progress or awaiting approval), or "" when there is none.
// Warehouse counts have a NULL outlet_id and ingredient counts live elsewhere, so neither counts.
func stockIODateFloor(ctx context.Context, q pgx.Tx, outletID string, zone *time.Location) (string, error) {
	var completed, started *time.Time
	if err := q.QueryRow(ctx,
		`SELECT max(completed_at) FILTER (WHERE status='completed'),
		        max(started_at) FILTER (WHERE status IN ('in_progress','pending_approval'))
		   FROM stock_counts WHERE outlet_id=$1`, outletID).Scan(&completed, &started); err != nil {
		return "", err
	}
	var latest *time.Time
	for _, t := range []*time.Time{completed, started} {
		if t != nil && (latest == nil || t.After(*latest)) {
			latest = t
		}
	}
	if latest == nil {
		return "", nil
	}
	return latest.In(zone).Format(stockIODayLayout), nil
}
