package write

import (
	"context"
	"testing"
)

func TestValidateSpinWheel(t *testing.T) {
	p1 := SpinWheelPrizeInput{ProductID: "P1", VariantSize: "30ml"}
	cfg := func(n int, prizes ...SpinWheelPrizeInput) *SpinWheelConfigInput {
		return &SpinWheelConfigInput{BundlesPerSpin: n, Prizes: prizes}
	}
	cases := []struct {
		name string
		p    Promotion
		want string
	}{
		{"valid", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, p1)}, ""},
		{"padded duplicate", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, p1, SpinWheelPrizeInput{ProductID: " P1 ", VariantSize: " 30ml "})}, "Hadiah spin wheel duplikat"},
		{"nil config", Promotion{Type: "spin_wheel"}, "Spin Wheel butuh pengaturan hadiah"},
		{"zero bundles", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(0, p1)}, "Bundel per putaran harus 1–20"},
		{"21 bundles", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(21, p1)}, "Bundel per putaran harus 1–20"},
		{"no prizes", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2)}, "Spin Wheel butuh minimal 1 hadiah"},
		{"duplicate", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, p1, p1)}, "Hadiah spin wheel duplikat"},
		{"blank size", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, SpinWheelPrizeInput{ProductID: "P1"})}, "Hadiah harus produk dan ukuran"},
		{"blank product", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, SpinWheelPrizeInput{VariantSize: "30ml"})}, "Hadiah harus produk dan ukuran"},
		{"code only", Promotion{Type: "spin_wheel", CodeOnly: true, SpinWheelConfig: cfg(2, p1)}, "Spin Wheel tidak bisa hanya via kode"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := validateSpinWheel(c.p)
			if c.want == "" {
				if err != nil {
					t.Fatalf("unexpected error %v", err)
				}
				return
			}
			if err == nil || err.Error() != c.want {
				t.Fatalf("err=%v want %q", err, c.want)
			}
		})
	}
}

func TestDefaultCombinableSpinWheel(t *testing.T) {
	no, yes := false, true
	if got := defaultCombinable(Promotion{Type: "spin_wheel", Combinable: &no}); got.Combinable == nil || !*got.Combinable {
		t.Fatal("spin_wheel with false must end true")
	}
	if got := defaultCombinable(Promotion{Type: "spin_wheel"}); got.Combinable == nil || !*got.Combinable {
		t.Fatal("spin_wheel with nil must end true")
	}
	if got := defaultCombinable(Promotion{Type: "bundle_discount", Combinable: &no}); got.Combinable == nil || *got.Combinable {
		t.Fatal("bundle_discount false must stay false")
	}
	if got := defaultCombinable(Promotion{Type: "bundle_discount"}); got.Combinable == nil || !*got.Combinable {
		t.Fatal("bundle_discount nil must become true")
	}
	if got := defaultCombinable(Promotion{Type: "percentage", Combinable: &yes}); got.Combinable == nil || !*got.Combinable {
		t.Fatal("other types untouched")
	}
}

// An inactive spin promo is validated like an active one: the checks run before the transaction, so a Repo with
// no pool proves the refusal happens first (a pass would reach the nil pool and panic).
func TestSpinWheelValidatedWhenInactive(t *testing.T) {
	bad := Promotion{Name: "Spin", Type: "spin_wheel", IsActive: false,
		SpinWheelConfig: &SpinWheelConfigInput{BundlesPerSpin: 21, Prizes: []SpinWheelPrizeInput{{ProductID: "P1", VariantSize: "30ml"}}}}
	r := &Repo{}
	if _, err := r.CreatePromotion(context.Background(), bad); err == nil || err.Error() != "Bundel per putaran harus 1–20" {
		t.Fatalf("create: err=%v", err)
	}
	if err := r.UpdatePromotion(context.Background(), "00000000-0000-4000-8000-000000000001", bad); err == nil || err.Error() != "Bundel per putaran harus 1–20" {
		t.Fatalf("update: err=%v", err)
	}
}

func TestSpinWheelTrimsPrizes(t *testing.T) {
	p := Promotion{Type: "spin_wheel", SpinWheelConfig: &SpinWheelConfigInput{BundlesPerSpin: 2,
		Prizes: []SpinWheelPrizeInput{{ProductID: " P1 ", VariantSize: " 30ml "}}}}
	if err := validateSpinWheel(p); err != nil {
		t.Fatal(err)
	}
	got := p.SpinWheelConfig.Prizes[0]
	if got.ProductID != "P1" || got.VariantSize != "30ml" {
		t.Fatalf("prize not trimmed in place: %+v", got)
	}
}

func TestSpinWheelLinkError(t *testing.T) {
	if err := spinWheelLinkError("spin_wheel"); err == nil || err.Error() != "Spin Wheel tidak bisa ditautkan ke kode" {
		t.Fatalf("err=%v", err)
	}
	if err := spinWheelLinkError("percentage"); err != nil {
		t.Fatal(err)
	}
}
