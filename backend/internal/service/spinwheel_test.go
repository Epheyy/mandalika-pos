package service

import (
	"encoding/json"
	"os"
	"testing"
)

// Pin: a spin_wheel promotion never discounts the cart. The explicit return in
// calcPromotionDiscount guards a future value field.
func TestCalcPromotionDiscountSpinWheelIsZero(t *testing.T) {
	res := Compute(PricingInput{
		Items:  []LineItem{{ProductID: "P1", Price: 100000, Quantity: 1, Subtotal: 100000}},
		Promos: []PromoSpec{{Kind: DiscountKind("spin_wheel"), Value: 50}},
	})
	if res.PromoDiscount != 0 {
		t.Fatalf("PromoDiscount=%v want 0", res.PromoDiscount)
	}
}

func TestSpinWheelSpinsGolden(t *testing.T) {
	raw, err := os.ReadFile("testdata/spin_wheel_spins_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name           string   `json:"name"`
		BundlesPerSpin int      `json:"bundlesPerSpin"`
		MinPurchase    *float64 `json:"minPurchase"`
		Subtotal       float64  `json:"subtotal"`
		Lines          []struct {
			BundleGroup *int `json:"bundleGroup"`
			IsReward    bool `json:"isReward"`
		} `json:"lines"`
		Spins int `json:"spins"`
	}
	if err = json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) != 10 {
		t.Fatal("golden fixture count changed", len(cases))
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			items := make([]OrderItem, 0, len(tc.Lines))
			for _, l := range tc.Lines {
				it := OrderItem{IsReward: l.IsReward}
				if l.BundleGroup != nil {
					it.BundleGroup = *l.BundleGroup
				}
				items = append(items, it)
			}
			cfg := &SpinWheelConfig{BundlesPerSpin: tc.BundlesPerSpin}
			if got := spinWheelSpins(cfg, tc.MinPurchase, tc.Subtotal, countSaleBundles(items)); got != tc.Spins {
				t.Fatalf("spins=%d want %d", got, tc.Spins)
			}
		})
	}
}

func TestSpinWheelSpinsNilConfig(t *testing.T) {
	if got := spinWheelSpins(nil, nil, 1e6, 5); got != 0 {
		t.Fatalf("nil cfg spins=%d want 0", got)
	}
}

func TestCountSaleBundlesDistinctGroups(t *testing.T) {
	items := []OrderItem{
		{BundleGroup: 1}, {BundleGroup: 1}, {BundleGroup: 1},
		{BundleGroup: 2}, {BundleGroup: 2},
		{BundleGroup: 3, IsReward: true},
		{},
	}
	if got := countSaleBundles(items); got != 2 {
		t.Fatalf("bundles=%d want 2", got)
	}
}

func TestSpinPrizeAllowedExactVariant(t *testing.T) {
	cfg := &SpinWheelConfig{Prizes: []SpinWheelPrize{{ProductID: "P1", VariantSize: "30ml"}}}
	if !spinPrizeAllowed(cfg, "P1", "30ml") {
		t.Fatal("P1/30ml should be allowed")
	}
	if spinPrizeAllowed(cfg, "P1", "50ml") {
		t.Fatal("P1/50ml should be refused")
	}
	whole := &SpinWheelConfig{Prizes: []SpinWheelPrize{{ProductID: "P1", VariantSize: ""}}}
	if spinPrizeAllowed(cfg, "P1", "") || spinPrizeAllowed(whole, "P1", "30ml") {
		t.Fatal("whole-product entry must not match a sized pick or vice versa")
	}
	if spinPrizeAllowed(nil, "P1", "30ml") {
		t.Fatal("nil config allows nothing")
	}
}

func TestEffectiveCombinable(t *testing.T) {
	for _, tc := range []struct {
		kind   DiscountKind
		stored bool
		want   bool
	}{
		{DiscountSpinWheel, false, true},
		{DiscountSpinWheel, true, true},
		{DiscountFixed, false, false},
		{DiscountFixed, true, true},
	} {
		if got := effectiveCombinable(tc.kind, tc.stored); got != tc.want {
			t.Fatalf("%s stored=%v got %v want %v", tc.kind, tc.stored, got, tc.want)
		}
	}
}

func TestParseSpinWheelConfig(t *testing.T) {
	for _, raw := range [][]byte{nil, {}, []byte("null")} {
		if c, err := parseSpinWheelConfig(raw); c != nil || err != nil {
			t.Fatalf("raw %q -> %v, %v", raw, c, err)
		}
	}
	c, err := parseSpinWheelConfig([]byte(`{"bundlesPerSpin":2,"prizes":[{"productId":"P1","variantSize":"30ml"}]}`))
	if err != nil || c == nil || c.BundlesPerSpin != 2 || len(c.Prizes) != 1 || c.Prizes[0].VariantSize != "30ml" {
		t.Fatalf("parse: %+v %v", c, err)
	}
	if _, err = parseSpinWheelConfig([]byte(`{`)); err == nil {
		t.Fatal("want error on bad json")
	}
}
