package write

import (
	"errors"
	"fmt"
	"time"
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
// (not one of the user-facing messages), so the caller answers 500.
func checkStockIODate(txDate, today, floor string) error {
	d, ok := parseStockIODay(txDate)
	if !ok {
		return errors.New("format tanggal transaksi harus YYYY-MM-DD")
	}
	t, ok := parseStockIODay(today)
	if !ok {
		// a server-side bug, not a client error: callers must answer 500
		return fmt.Errorf("stockio: malformed today %q", today)
	}
	if d.After(t) {
		return errors.New("tanggal transaksi tidak boleh di masa depan")
	}
	if d.Before(t.AddDate(0, 0, -stockIOBackdateDays)) {
		return errors.New("tanggal transaksi paling lama 7 hari yang lalu")
	}
	if floor != "" && txDate < today {
		f, ok := parseStockIODay(floor)
		if !ok {
			// fail closed: a non-empty floor that cannot be read must not let the date through
			return fmt.Errorf("stockio: malformed floor %q", floor)
		}
		if !d.After(f) {
			return errors.New("tanggal transaksi harus setelah stok opname terakhir outlet ini (" + f.Format("02/01/2006") + ")")
		}
	}
	return nil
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
