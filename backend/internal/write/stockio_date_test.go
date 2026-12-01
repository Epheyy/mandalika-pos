package write

import (
	"strings"
	"testing"
	"time"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/bizday"
)

func TestCheckStockIODate(t *testing.T) {
	const today = "2026-12-10"
	cases := []struct {
		name, date, floor, want string
	}{
		{"today", "2026-12-10", "", ""},
		{"today minus 7", "2026-12-03", "", ""},
		{"today minus 8", "2026-12-02", "", "tanggal transaksi paling lama 7 hari yang lalu"},
		{"future", "2026-12-11", "", "tanggal transaksi tidak boleh di masa depan"},
		{"bad format", "10-12-2026", "", "format tanggal transaksi harus YYYY-MM-DD"},
		{"impossible date", "2026-02-30", "", "format tanggal transaksi harus YYYY-MM-DD"},
		{"on floor", "2026-12-05", "2026-12-05", "tanggal transaksi harus setelah stok opname terakhir outlet ini (05/12/2026)"},
		{"after floor", "2026-12-06", "2026-12-05", ""},
		{"today never floored", "2026-12-10", "2026-12-10", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := checkStockIODate(c.date, today, c.floor)
			got := ""
			if err != nil {
				got = err.Error()
				// every user-facing refusal must be a 400 (apperr.Rejected), never an internal error
				if code, ok := apperr.CodeOf(err); !ok || code != apperr.Rejected {
					t.Errorf("checkStockIODate(%q, floor %q): code %q (%v); want apperr.Rejected", c.date, c.floor, code, ok)
				}
			}
			if got != c.want {
				t.Errorf("checkStockIODate(%q, floor %q) = %q; want %q", c.date, c.floor, got, c.want)
			}
		})
	}
}

func TestCheckStockIODate_MalformedInputsFailClosed(t *testing.T) {
	user := map[string]bool{
		"format tanggal transaksi harus YYYY-MM-DD":      true,
		"tanggal transaksi tidak boleh di masa depan":    true,
		"tanggal transaksi paling lama 7 hari yang lalu": true,
	}
	for name, args := range map[string][3]string{
		"bad floor": {"2026-12-08", "2026-12-10", "bogus"},
		"bad today": {"2026-12-08", "bogus", ""},
	} {
		err := checkStockIODate(args[0], args[1], args[2])
		if err == nil {
			t.Errorf("%s: want an error", name)
		} else if code, ok := apperr.CodeOf(err); ok {
			t.Errorf("%s: got coded error %q; a server bug must stay uncoded so it answers 500", name, code)
		} else if user[err.Error()] || strings.HasPrefix(err.Error(), "tanggal transaksi harus setelah") {
			t.Errorf("%s: got user-facing message %q; want an internal error", name, err)
		}
	}
}

func TestStockIOOccurredAt(t *testing.T) {
	zone := bizday.Zone("Asia/Makassar")
	submitted := time.Date(2026, 12, 10, 6, 15, 42, 123456789, time.UTC)
	got, err := stockIOOccurredAt("2026-12-08", submitted, zone)
	if err != nil {
		t.Fatal(err)
	}
	if want := time.Date(2026, 12, 8, 14, 15, 42, 0, zone); !got.Equal(want) || got.Format(time.RFC3339) != "2026-12-08T14:15:42+08:00" {
		t.Errorf("got %s; want 2026-12-08T14:15:42+08:00", got.Format(time.RFC3339))
	}
	if _, err := stockIOOccurredAt("nope", submitted, zone); err == nil {
		t.Error("bad date should error")
	}
}

func TestStockIOToday_UsesOutletZone(t *testing.T) {
	now := time.Date(2026, 12, 10, 15, 30, 0, 0, time.UTC)
	for tz, want := range map[string]string{"Asia/Jakarta": "2026-12-10", "Asia/Makassar": "2026-12-10", "Asia/Jayapura": "2026-12-11"} {
		if got := stockIOToday(bizday.Zone(tz), now); got != want {
			t.Errorf("%s: %s; want %s", tz, got, want)
		}
	}
}
