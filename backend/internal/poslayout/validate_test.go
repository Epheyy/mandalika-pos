package poslayout

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
)

func ids(n int) []uuid.UUID {
	out := make([]uuid.UUID, n)
	for i := range out {
		out[i] = uuid.New()
	}
	return out
}

func buttons(vs []uuid.UUID) []api.PosQuickButton {
	out := make([]api.PosQuickButton, len(vs))
	for i, v := range vs {
		out[i] = api.PosQuickButton{VariantId: v}
	}
	return out
}

func with(mut func(c *api.PosLayoutConfig)) api.PosLayoutConfig {
	c := Standar()
	mut(&c)
	return c
}

func TestValidate(t *testing.T) {
	dup := uuid.New()
	cases := []struct {
		name    string
		layout  string
		cfg     api.PosLayoutConfig
		code    string
		message string
	}{
		{name: "ok Standar", layout: "Standar", cfg: Standar()},
		{name: "blank name", layout: "   ", cfg: Standar(), code: "name_length", message: "Nama tata letak 1-60 karakter."},
		{name: "61-char name", layout: strings.Repeat("a", 61), cfg: Standar(), code: "name_length", message: "Nama tata letak 1-60 karakter."},
		{name: "60-char name", layout: strings.Repeat("a", 60), cfg: Standar()},
		{name: "font sm", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.FontSize = "sm" }), code: "font_size", message: "Ukuran huruf harus Sedang atau Besar."},
		{name: "cols 5", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.GridCols = 5 }), code: "grid_cols", message: "Kolom produk harus 2, 3, 4 atau 6."},
		{name: "25 buttons", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.QuickButtons = buttons(ids(25)) }), code: "quick_buttons_max", message: "Maksimal 24 tombol cepat."},
		{name: "24 buttons", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.QuickButtons = buttons(ids(24)) })},
		{name: "dup button", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.QuickButtons = buttons([]uuid.UUID{dup, dup}) }), code: "quick_button_duplicate", message: "Tombol cepat yang sama tidak boleh dua kali."},
		{name: "501 categoryOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.CategoryOrder = ids(501) }), code: "list_too_long", message: "Daftar urutan terlalu panjang."},
		{name: "501 hidden", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.HiddenCategoryIds = ids(501) }), code: "list_too_long", message: "Daftar urutan terlalu panjang."},
		{name: "2001 productOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.ProductOrder = ids(2001) }), code: "list_too_long", message: "Daftar urutan terlalu panjang."},
		{name: "2000 productOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.ProductOrder = ids(2000) })},
		{name: "dup productOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.ProductOrder = []uuid.UUID{dup, dup} }), code: "duplicate_id", message: "Daftar urutan berisi data ganda."},
		{name: "dup categoryOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.CategoryOrder = []uuid.UUID{dup, dup} }), code: "duplicate_id", message: "Daftar urutan berisi data ganda."},
		{name: "dup hidden", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.HiddenCategoryIds = []uuid.UUID{dup, dup} }), code: "duplicate_id", message: "Daftar urutan berisi data ganda."},
		{name: "nil id productOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.ProductOrder = []uuid.UUID{uuid.Nil} }), code: "invalid_id", message: "Data tata letak tidak valid."},
		{name: "nil id categoryOrder", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.CategoryOrder = []uuid.UUID{uuid.Nil} }), code: "invalid_id", message: "Data tata letak tidak valid."},
		{name: "nil id hidden", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.HiddenCategoryIds = []uuid.UUID{uuid.Nil} }), code: "invalid_id", message: "Data tata letak tidak valid."},
		{name: "nil id quick button", layout: "X", cfg: with(func(c *api.PosLayoutConfig) { c.QuickButtons = buttons([]uuid.UUID{uuid.Nil}) }), code: "invalid_id", message: "Data tata letak tidak valid."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := Validate(tc.layout, tc.cfg)
			if tc.code == "" {
				if err != nil {
					t.Fatalf("want nil, got %v", err)
				}
				return
			}
			var ve *Error
			if !errors.As(err, &ve) {
				t.Fatalf("want *Error, got %v", err)
			}
			if ve.Code != tc.code || ve.Message != tc.message {
				t.Fatalf("got %q / %q, want %q / %q", ve.Code, ve.Message, tc.code, tc.message)
			}
			if ve.Error() != tc.message {
				t.Fatalf("Error() = %q", ve.Error())
			}
		})
	}
}

func TestStandar(t *testing.T) {
	c := Standar()
	if c.FontSize != api.PosFontMd || c.GridCols != api.PosLayoutConfigGridColsN4 {
		t.Fatalf("font/cols = %v/%v", c.FontSize, c.GridCols)
	}
	if !c.ShowPrice || !c.ShowStock || c.ShowVariants {
		t.Fatalf("toggles = %v %v %v", c.ShowPrice, c.ShowStock, c.ShowVariants)
	}
	if c.CategoryOrder == nil || c.HiddenCategoryIds == nil || c.ProductOrder == nil || c.QuickButtons == nil {
		t.Fatal("slices must be non-nil")
	}
	if len(c.CategoryOrder)+len(c.HiddenCategoryIds)+len(c.ProductOrder)+len(c.QuickButtons) != 0 {
		t.Fatal("slices must be empty")
	}
}
