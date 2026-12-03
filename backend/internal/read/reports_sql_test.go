package read

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestReportSummarySQLShape pins the statement shape the speed work depends on (numbers in
// docs/qa/2026-12-04-ringkasan-summary-speed.md); the values themselves are gated by the A27 and SP
// Postgres gates. Every filter shape must number its placeholders 1..len(args) with none missing.
func TestReportSummarySQLShape(t *testing.T) {
	from := time.Date(2026, 9, 30, 17, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 1, 0)
	one := Scope{OutletID: "c6e75444-6385-d257-0d32-13d5c71ddb11"}
	all := Scope{CrossAll: true}
	cases := map[string]struct {
		f       OrderFilter
		limited bool
	}{
		"all outlets, dates":      {OrderFilter{Scope: all, DateFrom: "2026-01-01", DateTo: "2026-12-31"}, false},
		"unbounded":               {OrderFilter{Scope: all}, false},
		"one outlet, status":      {OrderFilter{Scope: one, DateFrom: "2026-06-15", DateTo: "2026-06-15", Status: "completed"}, false},
		"split":                   {OrderFilter{Scope: all, DateFrom: "2026-01-01", PaymentMethod: "split"}, false},
		"legacy instants":         {OrderFilter{Scope: all, FromInstant: &from, ToInstant: &to}, false},
		"q search, phone":         {OrderFilter{Scope: one, DateTo: "2026-12-31", Q: "0812345678", CustomerSearch: true}, false},
		"q search, shift":         {OrderFilter{Scope: one, ShiftID: "s1", Q: "MND"}, false},
		"method":                  {OrderFilter{Scope: all, DateFrom: "2026-01-01", DateTo: "2026-12-31", PaymentMethod: "qris"}, true},
		"method, outlet, q":       {OrderFilter{Scope: one, DateFrom: "2026-01-01", PaymentMethod: " Cash ", Q: "Kasir"}, true},
		"method, status, instant": {OrderFilter{Scope: one, FromInstant: &from, PaymentMethod: "card", Status: "refunded"}, true},
	}
	placeholder := regexp.MustCompile(`\$(\d+)`)
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			sql, args := reportSummarySQL(c.f)
			used := map[int]bool{}
			for _, m := range placeholder.FindAllStringSubmatch(sql, -1) {
				n, _ := strconv.Atoi(m[1])
				if n < 1 || n > len(args) {
					t.Fatalf("$%d outside 1..%d", n, len(args))
				}
				used[n] = true
			}
			if len(used) != len(args) {
				t.Fatalf("%d of %d arguments referenced", len(used), len(args))
			}
			// The per-line correlated refund subquery kept topProducts on one process (13 s of 27 s
			// on a year of load data); refunded units are summed per line of part-refunded sales only.
			if strings.Contains(sql, "WHERE ri.order_item_id = it.id") {
				t.Fatal("topProducts must not use a correlated refund-units subquery")
			}
			if got := strings.Count(sql, "AS MATERIALIZED"); got != 1 {
				t.Fatalf("want exactly one MATERIALIZED sale set, got %d", got)
			}
			if c.limited {
				if !strings.Contains(sql, "sbl AS (") || !strings.Contains(sql, "FROM sb o JOIN order_items it") {
					t.Fatal("a method filter keeps the per-(order, method) sbl and reads products from sb")
				}
				return
			}
			if strings.Contains(sql, "sbl AS (") {
				t.Fatal("without a method filter the 1M-group per-(order, method) aggregate must stay gone")
			}
			if !strings.Contains(sql, "FROM orders o JOIN order_items it") {
				t.Fatal("without a method filter topProducts reads orders directly (parallel workers)")
			}
			if !strings.Contains(sql, "FROM so o JOIN order_items it") {
				t.Fatal("the part-refunded sales come from the materialised sale set, not another orders scan")
			}
		})
	}
}
