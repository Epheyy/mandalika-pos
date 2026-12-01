package write

import (
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/ledger"
)

func TestStockIOKind(t *testing.T) {
	ok := []struct {
		dir, reason string
		kind        ledger.Kind
		sign        int
	}{
		{"in", "factory_delivery", ledger.KindReceipt, 1},
		{"in", "warranty", ledger.KindReceipt, 1},
		{"in", "found", ledger.KindAdjust, 1},
		{"in", "data_entry", ledger.KindAdjust, 1},
		{"in", "other", ledger.KindAdjust, 1},
		{"out", "damaged", ledger.KindWriteOff, -1},
		{"out", "expired", ledger.KindWriteOff, -1},
		{"out", "lost", ledger.KindWriteOff, -1},
		{"out", "tester_sample", ledger.KindWriteOff, -1},
		{"out", "gift_promo", ledger.KindWriteOff, -1},
		{"out", "data_entry", ledger.KindAdjust, -1},
		{"out", "other", ledger.KindWriteOff, -1},
	}
	for _, c := range ok {
		k, s, err := StockIOKind(c.dir, c.reason)
		if err != nil || k != c.kind || s != c.sign {
			t.Errorf("%s/%s = %v,%d,%v; want %v,%d", c.dir, c.reason, k, s, err, c.kind, c.sign)
		}
	}
	bad := [][2]string{{"in", "damaged"}, {"out", "found"}, {"out", "warranty"}, {"in", "gift_promo"},
		{"in", "count_variance"}, {"out", "opening"}, {"sideways", "other"}}
	for _, c := range bad {
		if _, _, err := StockIOKind(c[0], c[1]); err == nil {
			t.Errorf("%s/%s should error", c[0], c[1])
		}
	}
}

func TestStockIONeedsApproval(t *testing.T) {
	cases := []struct {
		on        bool
		codes     []string
		backdated bool
		want      bool
	}{
		{false, []string{"damaged"}, false, false},
		{true, []string{"factory_delivery", "warranty"}, false, false},
		{true, []string{"factory_delivery", "found"}, false, true},
		{true, []string{"data_entry"}, false, true},
		{false, []string{"factory_delivery"}, true, true},
		{true, []string{"factory_delivery"}, true, true},
		{true, []string{"damaged"}, true, true},
		{false, []string{"factory_delivery"}, false, false},
		{true, []string{"factory_delivery"}, false, false},
		{true, []string{"damaged"}, false, true},
	}
	for _, c := range cases {
		if got := stockIONeedsApproval(c.on, c.codes, c.backdated); got != c.want {
			t.Errorf("%v %v = %v; want %v", c.on, c.codes, got, c.want)
		}
	}
}

func goodLine() StockIOLineInput {
	return StockIOLineInput{ProductID: uuid.NewString(), VariantSize: "50ml", Direction: StockIOIn, Qty: 1, ReasonCode: "found"}
}

func TestValidateStockIOInput(t *testing.T) {
	mod := func(f func(l *StockIOLineInput)) StockIOInput {
		l := goodLine()
		f(&l)
		return StockIOInput{Lines: []StockIOLineInput{l}}
	}
	dup := goodLine()
	many := func(n int) StockIOInput {
		in := StockIOInput{}
		for i := 0; i < n; i++ {
			in.Lines = append(in.Lines, goodLine())
		}
		return in
	}
	cases := []struct {
		name string
		in   StockIOInput
		want string
	}{
		{"empty", StockIOInput{}, "dokumen wajib berisi minimal 1 baris"},
		{"too many", many(501), "maksimal 500 baris per dokumen"},
		{"max ok", many(500), ""},
		{"bad product", mod(func(l *StockIOLineInput) { l.ProductID = "x" }), "produk dan ukuran wajib diisi"},
		{"brace product id", mod(func(l *StockIOLineInput) { l.ProductID = "{" + l.ProductID + "}" }), "produk dan ukuran wajib diisi"},
		{"max qty ok", mod(func(l *StockIOLineInput) { l.Qty = MaxReceiptQty }), ""},
		{"over max qty", mod(func(l *StockIOLineInput) { l.Qty = MaxReceiptQty + 1 }), "jumlah melebihi batas maksimum"},
		{"duplicate trailing space size", StockIOInput{Lines: []StockIOLineInput{dup, func() StockIOLineInput { l := dup; l.VariantSize = "50ml "; return l }()}}, "baris dobel: produk, ukuran, arah dan alasan sama"},
		{"duplicate upper-case id", StockIOInput{Lines: []StockIOLineInput{dup, func() StockIOLineInput { l := dup; l.ProductID = strings.ToUpper(l.ProductID); return l }()}}, "baris dobel: produk, ukuran, arah dan alasan sama"},
		{"blank size", mod(func(l *StockIOLineInput) { l.VariantSize = "  " }), "produk dan ukuran wajib diisi"},
		{"zero qty", mod(func(l *StockIOLineInput) { l.Qty = 0 }), "jumlah harus bilangan bulat lebih dari 0"},
		{"neg qty", mod(func(l *StockIOLineInput) { l.Qty = -2 }), "jumlah harus bilangan bulat lebih dari 0"},
		{"bad direction", mod(func(l *StockIOLineInput) { l.Direction = "up" }), "arah harus Masuk atau Keluar"},
		{"reason mismatch", mod(func(l *StockIOLineInput) { l.ReasonCode = "damaged" }), "alasan tidak sesuai dengan arah"},
		{"other no note", mod(func(l *StockIOLineInput) { l.ReasonCode = "other"; l.Note = " " }), "alasan Lainnya wajib diisi catatan"},
		{"line note long", mod(func(l *StockIOLineInput) { l.Note = strings.Repeat("a", 501) }), "catatan terlalu panjang"},
		{"doc note long", StockIOInput{Note: strings.Repeat("a", 501), Lines: []StockIOLineInput{goodLine()}}, "catatan terlalu panjang"},
		{"doc note 500 ok", StockIOInput{Note: strings.Repeat("a", 500), Lines: []StockIOLineInput{goodLine()}}, ""},
		{"duplicate", StockIOInput{Lines: []StockIOLineInput{dup, dup}}, "baris dobel: produk, ukuran, arah dan alasan sama"},
		{"same sku other reason ok", StockIOInput{Lines: []StockIOLineInput{dup, func() StockIOLineInput { l := dup; l.ReasonCode = "data_entry"; return l }()}}, ""},
	}
	for _, c := range cases {
		err := validateStockIOInput(c.in)
		switch {
		case c.want == "" && err != nil:
			t.Errorf("%s: unexpected %v", c.name, err)
		case c.want != "" && (err == nil || err.Error() != c.want):
			t.Errorf("%s: got %v; want %q", c.name, err, c.want)
		}
	}
}
