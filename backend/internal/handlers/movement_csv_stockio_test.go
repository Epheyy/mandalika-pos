package handlers

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
)

// A stock in/out movement carries its line's reason in StockIoReasonCode (ReasonCode stays nil);
// the kartu stok CSV shows it in the kode_alasan column in the same raw style as the others.
func TestMovementCSVRowStockIOReasonCode(t *testing.T) {
	col := -1
	for i, h := range movementCSVHeader {
		if h == "kode_alasan" {
			col = i
		}
	}
	if col < 0 {
		t.Fatal("no kode_alasan column")
	}
	now := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	row := func(m api.StockMovementRow) []string {
		m.Id, m.OccurredAt, m.RecordedAt = uuid.New(), now, now
		out := movementCSVRow(m, time.UTC)
		if len(out) != len(movementCSVHeader) {
			t.Fatalf("row has %d cells, header %d", len(out), len(movementCSVHeader))
		}
		return out
	}
	damaged := api.StockIoReasonCode("damaged")
	adjust := api.InventoryReasonCode("found")
	for _, tt := range []struct {
		name string
		m    api.StockMovementRow
		want string
	}{
		{"stock-io line reason", api.StockMovementRow{Kind: "write_off", RefType: "stock_io", StockIoReasonCode: &damaged}, "damaged"},
		{"adjustment reason wins", api.StockMovementRow{Kind: "adjust", RefType: "adjustment", ReasonCode: &adjust, StockIoReasonCode: &damaged}, "found"},
		{"no reason at all", api.StockMovementRow{Kind: "sale", RefType: "order"}, ""},
	} {
		if got := row(tt.m)[col]; got != tt.want {
			t.Errorf("%s: kode_alasan %q want %q", tt.name, got, tt.want)
		}
	}
}
