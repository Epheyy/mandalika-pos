package write

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/mandalika/pos-backend/internal/apperr"
)

// Retur ke Gudang: a store sends stock back to a warehouse. Pure model here; the write path
// (create/approve/send/check-in) lives in later files.

// docTypeStoreReturn is the inventory_doc_events doc_type of a Retur.
const docTypeStoreReturn = "store_return"

// maxStoreReturnLineNoteRunes caps a line note.
const maxStoreReturnLineNoteRunes = 500

// storeReturnReasons maps the stored reason code to its label.
var storeReturnReasons = map[string]string{
	"damaged": "Barang rusak", "wrong_item": "Salah kirim", "wrong_variant": "Salah varian",
	"overstock": "Overstock", "not_as_ordered": "Barang tidak sesuai", "unsellable": "Produk tidak layak jual",
	"defective": "Produk cacat", "near_expiry": "Mendekati kedaluwarsa", "other": "Alasan lainnya",
}

// StoreReturnLineInput is one line of a Retur draft.
type StoreReturnLineInput struct {
	ProductID   string `json:"productId"`
	VariantSize string `json:"variantSize"`
	Qty         int    `json:"qty"`
	ReasonCode  string `json:"reasonCode"`
	Note        string `json:"note"`
}

// StoreReturnInput is the create/update body.
type StoreReturnInput struct {
	WarehouseID string                 `json:"warehouseId"`
	Note        string                 `json:"note"`
	Lines       []StoreReturnLineInput `json:"lines"`
}

// StoreReturnCheckInLine is the warehouse's count of one line: Baik + Rusak + Hilang = sent qty.
type StoreReturnCheckInLine struct {
	LineID     string `json:"lineId"`
	GoodQty    int    `json:"goodQty"`
	DamagedQty int    `json:"damagedQty"`
	MissingQty int    `json:"missingQty"`
}

// StoreReturnCheckIn is the check-in body.
type StoreReturnCheckIn struct {
	Note  string                   `json:"note"`
	Lines []StoreReturnCheckInLine `json:"lines"`
}

// storeReturnLine is a loaded store_return_lines row.
type storeReturnLine struct {
	id, pid, size, productName string
	qty                        int
}

type checkInQty struct{ good, damaged, missing int }

func errStoreReturnRejected(format string, a ...any) error {
	return apperr.Wrap(apperr.Rejected, fmt.Errorf(format, a...))
}

// storeReturnTransition returns the status an action leads to, or a Conflict refusal.
func storeReturnTransition(from, action string) (string, error) {
	switch action {
	case "submit":
		if from == "draft" {
			return "submitted", nil
		}
	case "approve":
		if from == "submitted" {
			return "approved", nil
		}
	case "reject":
		if from == "submitted" {
			return "rejected", nil
		}
	case "send":
		if from == "approved" {
			return "sent", nil
		}
	case "cancel":
		switch from {
		case "draft", "submitted", "approved", "sent":
			return "cancelled", nil
		}
	case "check_in":
		if from == "sent" {
			return "checked_in", nil
		}
	}
	return "", errRequisitionDenied(from)
}

// validateStoreReturnInput checks a draft: warehouse, lines (as a transfer's), reasons and notes.
func validateStoreReturnInput(in StoreReturnInput) error {
	if _, err := uuid.Parse(in.WarehouseID); err != nil {
		return errStoreReturnRejected("Gudang tujuan tidak ditemukan atau tidak aktif.")
	}
	items := make([]TransferItemInput, len(in.Lines))
	for i, l := range in.Lines {
		items[i] = TransferItemInput{ProductID: l.ProductID, VariantSize: l.VariantSize, Qty: l.Qty}
	}
	if err := validateItems(items); err != nil {
		return apperr.Wrap(apperr.Rejected, err)
	}
	if utf8.RuneCountInString(in.Note) > MaxRequisitionNoteRunes {
		return errStoreReturnRejected("catatan terlalu panjang (maksimal %d karakter)", MaxRequisitionNoteRunes)
	}
	for _, l := range in.Lines {
		if _, err := uuid.Parse(l.ProductID); err != nil {
			return errStoreReturnRejected("produk tidak valid")
		}
		if strings.TrimSpace(l.VariantSize) == "" {
			return errStoreReturnRejected("ukuran wajib diisi")
		}
		if _, ok := storeReturnReasons[l.ReasonCode]; !ok {
			return errStoreReturnRejected("Alasan retur tidak valid.")
		}
		if l.ReasonCode == "other" && strings.TrimSpace(l.Note) == "" {
			return errStoreReturnRejected("Alasan lainnya wajib diisi catatan.")
		}
		if utf8.RuneCountInString(l.Note) > maxStoreReturnLineNoteRunes {
			return errStoreReturnRejected("catatan baris terlalu panjang (maksimal %d karakter)", maxStoreReturnLineNoteRunes)
		}
	}
	return nil
}

// resolveCheckIn validates a check-in against the stored lines and returns the split per line id.
func resolveCheckIn(lines []storeReturnLine, in StoreReturnCheckIn) (map[string]checkInQty, error) {
	const once = "Setiap baris retur harus diisi tepat satu kali."
	byID := make(map[string]storeReturnLine, len(lines))
	for _, l := range lines {
		byID[l.id] = l
	}
	out := make(map[string]checkInQty, len(in.Lines))
	for _, it := range in.Lines {
		id := it.LineID
		if u, err := uuid.Parse(id); err == nil {
			id = u.String()
		}
		if _, ok := byID[id]; !ok {
			return nil, errStoreReturnRejected(once)
		}
		if _, dup := out[id]; dup {
			return nil, errStoreReturnRejected(once)
		}
		out[id] = checkInQty{good: it.GoodQty, damaged: it.DamagedQty, missing: it.MissingQty}
	}
	if len(out) != len(lines) {
		return nil, errStoreReturnRejected(once)
	}
	for _, q := range out {
		if q.good < 0 || q.damaged < 0 || q.missing < 0 {
			return nil, errStoreReturnRejected("Jumlah Baik, Rusak dan Hilang tidak boleh negatif.")
		}
	}
	if utf8.RuneCountInString(in.Note) > MaxRequisitionNoteRunes {
		return nil, errStoreReturnRejected("catatan terlalu panjang (maksimal %d karakter)", MaxRequisitionNoteRunes)
	}
	needsNote := false
	for _, l := range lines {
		q := out[l.id]
		// Each count alone is capped first so a crafted huge value cannot overflow the sum below.
		if q.good > l.qty || q.damaged > l.qty || q.missing > l.qty {
			return nil, errStoreReturnRejected("Baik + Rusak + Hilang harus sama dengan jumlah dikirim (%s %s: %d).", l.productName, l.size, l.qty)
		}
		if q.good+q.damaged+q.missing != l.qty {
			return nil, errStoreReturnRejected("Baik + Rusak + Hilang harus sama dengan jumlah dikirim (%s %s: %d).", l.productName, l.size, l.qty)
		}
		if q.damaged > 0 || q.missing > 0 {
			needsNote = true
		}
	}
	if needsNote && strings.TrimSpace(in.Note) == "" {
		return nil, errStoreReturnRejected("Catatan wajib diisi bila ada barang Rusak atau Hilang.")
	}
	return out, nil
}
