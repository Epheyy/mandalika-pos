package write

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/mandalika/pos-backend/internal/ledger"
)

// Stok Masuk/Keluar rules. The reason sets here mirror the CHECK constraints of migration 0106.

const (
	StockIOIn         = "in"
	StockIOOut        = "out"
	maxStockIOLines   = 500
	maxStockIONoteLen = 500
)

type StockIOLineInput struct {
	ProductID   string `json:"productId"`
	VariantSize string `json:"variantSize"`
	Direction   string `json:"direction"`
	Qty         int    `json:"qty"`
	ReasonCode  string `json:"reasonCode"`
	Note        string `json:"note"`
}

type StockIOInput struct {
	Note string `json:"note"`
	// TransactionDate is the outlet-local YYYY-MM-DD day; empty means today in the outlet zone.
	TransactionDate string             `json:"transactionDate"`
	Lines           []StockIOLineInput `json:"lines"`
}

type stockIOReason struct {
	kind ledger.Kind
	sign int
}

// stockIOReasons is the single source of the valid (direction, reason) pairs.
var stockIOReasons = map[string]map[string]stockIOReason{
	StockIOIn: {
		"factory_delivery": {ledger.KindReceipt, 1},
		"warranty":         {ledger.KindReceipt, 1},
		"found":            {ledger.KindAdjust, 1},
		"data_entry":       {ledger.KindAdjust, 1},
		"other":            {ledger.KindAdjust, 1},
	},
	StockIOOut: {
		"damaged":       {ledger.KindWriteOff, -1},
		"expired":       {ledger.KindWriteOff, -1},
		"lost":          {ledger.KindWriteOff, -1},
		"tester_sample": {ledger.KindWriteOff, -1},
		"gift_promo":    {ledger.KindWriteOff, -1},
		"data_entry":    {ledger.KindAdjust, -1},
		"other":         {ledger.KindWriteOff, -1},
	},
}

// StockIOKind returns the ledger kind and sign (+1 / -1) of a line; an error for any
// pair outside the reason table.
func StockIOKind(direction, reasonCode string) (ledger.Kind, int, error) {
	r, ok := stockIOReasons[direction][reasonCode]
	if !ok {
		return "", 0, fmt.Errorf("alasan tidak sesuai dengan arah")
	}
	return r.kind, r.sign, nil
}

// stockIONeedsApproval is true for a backdated document, else iff approvalOn and some code is not
// factory_delivery/warranty.
func stockIONeedsApproval(approvalOn bool, reasonCodes []string, backdated bool) bool {
	if backdated {
		return true
	}
	if !approvalOn {
		return false
	}
	for _, c := range reasonCodes {
		if c != "factory_delivery" && c != "warranty" {
			return true
		}
	}
	return false
}

func validateStockIOInput(in StockIOInput) error {
	if len(in.Lines) == 0 {
		return errors.New("dokumen wajib berisi minimal 1 baris")
	}
	if len(in.Lines) > maxStockIOLines {
		return errors.New("maksimal 500 baris per dokumen")
	}
	if utf8.RuneCountInString(in.Note) > maxStockIONoteLen {
		return errors.New("catatan terlalu panjang")
	}
	type key struct{ pid, size, dir, reason string }
	seen := make(map[key]bool, len(in.Lines))
	for _, l := range in.Lines {
		if !isUUID(l.ProductID) || strings.TrimSpace(l.VariantSize) == "" {
			return errors.New("produk dan ukuran wajib diisi")
		}
		if l.Qty <= 0 {
			return errors.New("jumlah harus bilangan bulat lebih dari 0")
		}
		if l.Qty > MaxReceiptQty {
			return errors.New("jumlah melebihi batas maksimum")
		}
		if l.Direction != StockIOIn && l.Direction != StockIOOut {
			return errors.New("arah harus Masuk atau Keluar")
		}
		if _, _, err := StockIOKind(l.Direction, l.ReasonCode); err != nil {
			return err
		}
		if l.ReasonCode == "other" && strings.TrimSpace(l.Note) == "" {
			return errors.New("alasan Lainnya wajib diisi catatan")
		}
		if utf8.RuneCountInString(l.Note) > maxStockIONoteLen {
			return errors.New("catatan terlalu panjang")
		}
		k := key{strings.ToLower(l.ProductID), strings.TrimSpace(l.VariantSize), l.Direction, l.ReasonCode}
		if seen[k] {
			return errors.New("baris dobel: produk, ukuran, arah dan alasan sama")
		}
		seen[k] = true
	}
	return nil
}
