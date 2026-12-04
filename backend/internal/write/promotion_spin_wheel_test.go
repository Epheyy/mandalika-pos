package write

import "testing"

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
		{"valid when inactive too", Promotion{Type: "spin_wheel", SpinWheelConfig: cfg(2, p1)}, ""},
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
