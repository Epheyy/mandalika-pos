// Package poslayout validates cashier layouts ("Tata Letak Kasir"). Presentation only: a layout
// never changes prices, promos, stock or the sale path. The Backoffice editor enforces the same
// limits client-side; this is the authority.
package poslayout

import (
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/receipttpl"
)

const (
	NameMax         = 60
	QuickButtonsMax = 24
	CategoryListMax = 500
	ProductOrderMax = 2000
	LayoutsMax      = 50
)

// Error is a layout refusal: a stable Code and the Indonesian message the Backoffice shows.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

func refuse(code, message string) *Error { return &Error{Code: code, Message: message} }

// Standar is the built-in default layout. Slices are non-nil so they marshal as [] not null.
func Standar() api.PosLayoutConfig {
	return api.PosLayoutConfig{
		FontSize:          api.PosFontMd,
		GridCols:          api.PosLayoutConfigGridColsN4,
		ShowPrice:         true,
		ShowStock:         true,
		ShowVariants:      false,
		CategoryOrder:     []uuid.UUID{},
		HiddenCategoryIds: []uuid.UUID{},
		ProductOrder:      []uuid.UUID{},
		QuickButtons:      []api.PosQuickButton{},
	}
}

// Validate returns nil or the first *Error. Order: name, fontSize, gridCols, quick-button count,
// list lengths, nil ids, then duplicates (quick buttons first, then the three lists).
func Validate(name string, c api.PosLayoutConfig) error {
	if n := utf8.RuneCountInString(receipttpl.TrimName(name)); n < 1 || n > NameMax {
		return refuse("name_length", "Nama tata letak 1-60 karakter.")
	}
	if !c.FontSize.Valid() {
		return refuse("font_size", "Ukuran huruf harus Sedang atau Besar.")
	}
	if !c.GridCols.Valid() {
		return refuse("grid_cols", "Kolom produk harus 2, 3, 4 atau 6.")
	}
	if len(c.QuickButtons) > QuickButtonsMax {
		return refuse("quick_buttons_max", "Maksimal 24 tombol cepat.")
	}
	if len(c.CategoryOrder) > CategoryListMax || len(c.HiddenCategoryIds) > CategoryListMax || len(c.ProductOrder) > ProductOrderMax {
		return refuse("list_too_long", "Daftar urutan terlalu panjang.")
	}
	buttonIDs := make([]uuid.UUID, len(c.QuickButtons))
	for i, b := range c.QuickButtons {
		buttonIDs[i] = b.VariantId
	}
	lists := [][]uuid.UUID{buttonIDs, c.CategoryOrder, c.HiddenCategoryIds, c.ProductOrder}
	for _, l := range lists {
		for _, id := range l {
			if id == uuid.Nil {
				return refuse("invalid_id", "Data tata letak tidak valid.")
			}
		}
	}
	if hasDuplicate(buttonIDs) {
		return refuse("quick_button_duplicate", "Tombol cepat yang sama tidak boleh dua kali.")
	}
	for _, l := range lists[1:] {
		if hasDuplicate(l) {
			return refuse("duplicate_id", "Daftar urutan berisi data ganda.")
		}
	}
	return nil
}

func hasDuplicate(ids []uuid.UUID) bool {
	seen := make(map[uuid.UUID]struct{}, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			return true
		}
		seen[id] = struct{}{}
	}
	return false
}
