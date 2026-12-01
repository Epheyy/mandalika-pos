package write

import (
	"testing"

	"github.com/mandalika/pos-backend/internal/ledger"
)

func TestCountLedgerDocKind(t *testing.T) {
	const id = "00000000-0000-4000-8000-0000000000c1"
	for _, tt := range []struct {
		countType string
		kind      ledger.Kind
		key       string
	}{
		{"regular", ledger.KindCount, "count:" + id},
		{"go_live", ledger.KindOpening, "opening:count:" + id},
	} {
		for _, loc := range []countLoc{{outletID: "o1"}, {warehouseID: "w1"}} {
			doc := countLedgerDoc(id, loc, "actor", 3, tt.countType)
			if doc.Kind != tt.kind || doc.Key != tt.key {
				t.Errorf("%s: kind %q key %q, want %q %q", tt.countType, doc.Kind, doc.Key, tt.kind, tt.key)
			}
			if doc.RefType != "stock_count" || doc.RefID != id {
				t.Errorf("%s: ref %q/%q, want stock_count/%s", tt.countType, doc.RefType, doc.RefID, id)
			}
		}
	}
}
