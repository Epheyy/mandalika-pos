package write

import (
	"fmt"
	"math"
	"strings"
	"testing"

	"github.com/mandalika/pos-backend/internal/apperr"
)

func TestStoreReturnTransition(t *testing.T) {
	ok := []struct{ from, action, to string }{
		{"draft", "submit", "submitted"},
		{"submitted", "approve", "approved"},
		{"submitted", "reject", "rejected"},
		{"approved", "send", "sent"},
		{"draft", "cancel", "cancelled"},
		{"submitted", "cancel", "cancelled"},
		{"approved", "cancel", "cancelled"},
		{"sent", "cancel", "cancelled"},
		{"sent", "check_in", "checked_in"},
	}
	allowed := map[string]bool{}
	for _, c := range ok {
		allowed[c.from+"/"+c.action] = true
		got, err := storeReturnTransition(c.from, c.action)
		if err != nil || got != c.to {
			t.Errorf("%s/%s = %q, %v; want %q", c.from, c.action, got, err, c.to)
		}
	}
	statuses := []string{"draft", "submitted", "approved", "sent", "checked_in", "rejected", "cancelled"}
	for _, from := range statuses {
		for _, action := range []string{"submit", "approve", "reject", "send", "cancel", "check_in", "bogus"} {
			if allowed[from+"/"+action] {
				continue
			}
			_, err := storeReturnTransition(from, action)
			code, _ := apperr.CodeOf(err)
			want := "aksi tidak diizinkan dari status '" + from + "'"
			if code != apperr.Conflict || err == nil || !strings.Contains(err.Error(), want) {
				t.Errorf("%s/%s: want Conflict %q, got %v", from, action, want, err)
			}
		}
	}
}

func TestValidateStoreReturnInput(t *testing.T) {
	const wh = "11111111-1111-4111-8111-111111111111"
	const p1 = "22222222-2222-4222-8222-222222222222"
	const p2 = "33333333-3333-4333-8333-333333333333"
	line := func(pid, size string, qty int, reason, note string) StoreReturnLineInput {
		return StoreReturnLineInput{ProductID: pid, VariantSize: size, Qty: qty, ReasonCode: reason, Note: note}
	}
	good := []StoreReturnLineInput{line(p1, "M", 1, "damaged", "")}
	cases := []struct {
		name string
		in   StoreReturnInput
		want string // "" = ok
	}{
		{"ok", StoreReturnInput{WarehouseID: wh, Lines: good}, ""},
		{"bad warehouse", StoreReturnInput{WarehouseID: "x", Lines: good}, "Gudang tujuan tidak ditemukan atau tidak aktif."},
		{"blank warehouse", StoreReturnInput{Lines: good}, "Gudang tujuan tidak ditemukan atau tidak aktif."},
		{"no lines", StoreReturnInput{WarehouseID: wh}, "minimal satu item"},
		{"qty 0", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p1, "M", 0, "damaged", "")}}, "qty harus lebih dari 0"},
		{"duplicate sku", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{
			line(p1, "M", 1, "damaged", ""), line(p1, "M", 2, "overstock", "")}}, "gabungkan jumlahnya"},
		{"same product other size", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{
			line(p1, "M", 1, "damaged", ""), line(p1, "L", 2, "overstock", "")}}, ""},
		{"bad reason", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p1, "M", 1, "foo", "")}}, "Alasan retur tidak valid."},
		{"other blank note", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p1, "M", 1, "other", "  ")}}, "Alasan lainnya wajib diisi catatan."},
		{"other with note", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p1, "M", 1, "other", "x")}}, ""},
		{"note too long", StoreReturnInput{WarehouseID: wh, Note: strings.Repeat("a", 1001), Lines: good}, "catatan terlalu panjang"},
		{"note at limit", StoreReturnInput{WarehouseID: wh, Note: strings.Repeat("a", 1000), Lines: good}, ""},
		{"line note too long", StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p1, "M", 1, "damaged", strings.Repeat("a", 501))}}, "catatan baris terlalu panjang"},
	}
	for _, c := range cases {
		err := validateStoreReturnInput(c.in)
		if c.want == "" {
			if err != nil {
				t.Errorf("%s: unexpected %v", c.name, err)
			}
			continue
		}
		code, _ := apperr.CodeOf(err)
		if err == nil || code != apperr.Rejected || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: want Rejected %q, got %v (%v)", c.name, c.want, err, code)
		}
	}
	for _, r := range []string{"damaged", "wrong_item", "wrong_variant", "overstock", "not_as_ordered", "unsellable", "defective", "near_expiry", "other"} {
		in := StoreReturnInput{WarehouseID: wh, Lines: []StoreReturnLineInput{line(p2, "M", 1, r, "n")}}
		if err := validateStoreReturnInput(in); err != nil {
			t.Errorf("reason %s refused: %v", r, err)
		}
	}
	if len(storeReturnReasons) != 9 || storeReturnReasons["damaged"] != "Barang rusak" {
		t.Errorf("reason labels: %v", storeReturnReasons)
	}
}

func TestResolveCheckIn(t *testing.T) {
	lines := []storeReturnLine{
		{id: "L1", pid: "P1", size: "M", productName: "P1", qty: 5},
		{id: "L2", pid: "P2", size: "M", productName: "P2", qty: 2},
	}
	ci := func(note string, ls ...StoreReturnCheckInLine) StoreReturnCheckIn {
		return StoreReturnCheckIn{Note: note, Lines: ls}
	}
	l := func(id string, g, d, m int) StoreReturnCheckInLine {
		return StoreReturnCheckInLine{LineID: id, GoodQty: g, DamagedQty: d, MissingQty: m}
	}
	const once = "Setiap baris retur harus diisi tepat satu kali."
	cases := []struct {
		name string
		in   StoreReturnCheckIn
		want string
	}{
		{"ok with note", ci("pecah 1, hilang 1", l("L1", 3, 1, 1), l("L2", 2, 0, 0)), ""},
		{"no note with damage", ci("", l("L1", 3, 1, 1), l("L2", 2, 0, 0)), "Catatan wajib diisi bila ada barang Rusak atau Hilang."},
		{"blank note with damage", ci("  ", l("L1", 3, 1, 1), l("L2", 2, 0, 0)), "Catatan wajib diisi bila ada barang Rusak atau Hilang."},
		{"sum short", ci("n", l("L1", 3, 1, 0), l("L2", 2, 0, 0)), "Baik + Rusak + Hilang harus sama dengan jumlah dikirim (P1 M: 5)."},
		{"sum over", ci("n", l("L1", 4, 1, 1), l("L2", 2, 0, 0)), "Baik + Rusak + Hilang harus sama dengan jumlah dikirim (P1 M: 5)."},
		{"line twice", ci("n", l("L1", 5, 0, 0), l("L1", 5, 0, 0)), once},
		{"line missing", ci("n", l("L1", 5, 0, 0)), once},
		{"unknown line", ci("n", l("L1", 5, 0, 0), l("L2", 2, 0, 0), l("L9", 1, 0, 0)), once},
		{"negative", ci("n", l("L1", 6, -1, 0), l("L2", 2, 0, 0)), "Jumlah Baik, Rusak dan Hilang tidak boleh negatif."},
		{"huge count cannot overflow the sum", ci("n", l("L1", math.MaxInt64, math.MaxInt64, 0), l("L2", 2, 0, 0)), "Baik + Rusak + Hilang harus sama dengan jumlah dikirim (P1 M: 5)."},
		{"huge missing", ci("n", l("L1", 5, 0, math.MaxInt64), l("L2", 2, 0, 0)), "Baik + Rusak + Hilang harus sama dengan jumlah dikirim (P1 M: 5)."},
		{"overflow that wraps to exactly qty", ci("n", l("L1", math.MaxInt64, math.MaxInt64, 7), l("L2", 2, 0, 0)), "Baik + Rusak + Hilang harus sama dengan jumlah dikirim (P1 M: 5)."},
		{"note too long", ci(strings.Repeat("a", MaxRequisitionNoteRunes+1), l("L1", 5, 0, 0), l("L2", 2, 0, 0)), fmt.Sprintf("catatan terlalu panjang (maksimal %d karakter)", MaxRequisitionNoteRunes)},
		{"all good no note", ci("", l("L1", 5, 0, 0), l("L2", 2, 0, 0)), ""},
	}
	for _, c := range cases {
		got, err := resolveCheckIn(lines, c.in)
		if c.want == "" {
			if err != nil {
				t.Errorf("%s: unexpected %v", c.name, err)
			} else if len(got) != 2 {
				t.Errorf("%s: resolved %d lines", c.name, len(got))
			}
			continue
		}
		code, _ := apperr.CodeOf(err)
		if err == nil || code != apperr.Rejected || err.Error() != c.want {
			t.Errorf("%s: want Rejected %q, got %v (%v)", c.name, c.want, err, code)
		}
	}
	got, _ := resolveCheckIn(lines, ci("pecah 1, hilang 1", l("L1", 3, 1, 1), l("L2", 2, 0, 0)))
	if got["L1"] != (checkInQty{good: 3, damaged: 1, missing: 1}) {
		t.Errorf("L1 = %+v", got["L1"])
	}
}
