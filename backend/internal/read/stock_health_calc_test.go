package read

import "testing"

func TestDaysOfInventory(t *testing.T) {
	ptr := func(n int) *int { return &n }
	cases := []struct {
		name                           string
		stock, soldLast30, sellingDays int
		want                           *int
	}{
		{"full window", 14, 35, 30, ptr(12)},
		{"one selling day", 5, 3, 1, ptr(1)},
		{"integer division floors", 7, 3, 10, ptr(23)},
		{"nothing on hand", 0, 5, 30, ptr(0)},
		{"negative stock is zero", -2, 5, 30, ptr(0)},
		{"no sales is absent", 10, 0, 30, nil},
		{"no sales and no stock is absent", 0, 0, 30, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := DaysOfInventory(c.stock, c.soldLast30, c.sellingDays)
			switch {
			case got == nil && c.want == nil:
			case got == nil || c.want == nil || *got != *c.want:
				t.Fatalf("DaysOfInventory(%d,%d,%d) = %v, want %v", c.stock, c.soldLast30, c.sellingDays, got, c.want)
			}
		})
	}
}
