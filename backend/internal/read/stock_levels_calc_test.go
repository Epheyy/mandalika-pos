package read

import "testing"

func ip(n int) *int { return &n }

func eqPtr(a, b *int) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }

func TestComputeLevels(t *testing.T) {
	// Defaults L3 C14 S3 unless a case sets them.
	in := func(sold, days, stock int) LevelInput {
		return LevelInput{Stock: stock, SoldLast30: sold, SellingDays: days, LeadDays: 3, CoverDays: 14, SafetyDays: 3}
	}
	with := func(base LevelInput, f func(*LevelInput)) LevelInput { f(&base); return base }
	cases := []struct {
		name    string
		in      LevelInput
		min     *int
		fromPar bool
		target  int
		saran   int
		low     bool
		over    int
	}{
		{"spec worked example", with(in(60, 30, 8), func(x *LevelInput) { x.Par, x.Max, x.InTransit = ip(10), ip(50), 6 }), ip(10), true, 40, 26, true, 0},
		{"outlet live 10 days", in(20, 10, 0), ip(12), false, 40, 40, true, 0},
		{"avg 0 with PAR", with(in(0, 30, 2), func(x *LevelInput) { x.Par = ip(5) }), ip(5), true, 5, 3, true, 0},
		{"avg 0 without PAR", in(0, 30, 0), nil, false, 0, 0, false, 0},
		{"negative on hand", with(in(60, 30, -3), func(x *LevelInput) { x.Par = ip(10) }), ip(10), true, 40, 40, true, 0},
		{"saran capped by max minus stock", with(in(60, 30, 8), func(x *LevelInput) { x.Par, x.Max = ip(10), ip(20) }), ip(10), true, 20, 12, true, 0},
		{"never below zero", with(in(60, 30, 8), func(x *LevelInput) { x.Max, x.InTransit, x.Outstanding = ip(20), 6, 10 }), ip(12), false, 20, 0, true, 0},
		{"calculated min above max, over", with(in(60, 30, 11), func(x *LevelInput) { x.Max = ip(10) }), ip(10), false, 10, 0, false, 1},
		{"calculated min above max, low", with(in(60, 30, 9), func(x *LevelInput) { x.Max = ip(10) }), ip(10), false, 10, 1, true, 0},
		{"outlet override lead 7", with(in(60, 30, 8), func(x *LevelInput) { x.Par, x.Max, x.InTransit, x.LeadDays = ip(10), ip(50), 6, 7 }), ip(10), true, 48, 34, true, 0},
		{"safety 0", with(in(60, 30, 100), func(x *LevelInput) { x.SafetyDays = 0 }), ip(6), false, 34, 0, false, 0},
		{"rounding up", in(1, 30, 5), ip(1), false, 1, 0, false, 0},
		{"over 12", with(in(0, 30, 62), func(x *LevelInput) { x.Max = ip(50) }), nil, false, 0, 0, false, 12},
		{"at max is not over", with(in(0, 30, 50), func(x *LevelInput) { x.Max = ip(50) }), nil, false, 0, 0, false, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := ComputeLevels(c.in)
			if !eqPtr(got.Min, c.min) || got.MinFromPar != c.fromPar || got.Target != c.target || got.Saran != c.saran || got.Low != c.low || got.Over != c.over {
				t.Fatalf("got %+v (min %v), want min %v fromPar %v target %d saran %d low %v over %d",
					got, got.Min, c.min, c.fromPar, c.target, c.saran, c.low, c.over)
			}
		})
	}
}
