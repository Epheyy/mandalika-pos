package read

// Min / Maks levels and the order suggestion ("Saran") of one outlet variant (spec section 5).
// Pure arithmetic on slice 1's unrounded SoldLast30/SellingDays integers: the average daily sales
// is never rounded before it is multiplied (stock_health_calc.go).

// LevelInput is one variant of one outlet. SellingDays >= 1 and SoldLast30 >= 0 come from StockHealth.
type LevelInput struct {
	Stock, InTransit, Outstanding, SoldLast30, SellingDays int
	Par, Max                                               *int
	LeadDays, CoverDays, SafetyDays                        int
}

// Levels is the result. Min is nil when there is no PAR and nothing sold. Over is stock - Maks when
// stock is above Maks, else 0.
type Levels struct {
	Min        *int
	MinFromPar bool
	Target     int
	Saran      int
	Low        bool
	Over       int
}

// ComputeLevels applies the formulas in their binding order: Min (PAR, else the days of sales
// that cover lead time and safety, capped at Maks), Target (cover, raised to Min, lowered to
// Maks), Saran (what the target still lacks after stock, in transit and outstanding requests).
func ComputeLevels(in LevelInput) Levels {
	days := in.SellingDays
	if days < 1 {
		days = 1
	}
	need := func(d int) int { return (in.SoldLast30*d + days - 1) / days }
	var l Levels
	min, hasMin := 0, false
	switch {
	case in.Par != nil:
		min, hasMin, l.MinFromPar = *in.Par, true, true
	case in.SoldLast30 > 0:
		min, hasMin = need(in.LeadDays+in.SafetyDays), true
		if in.Max != nil && min > *in.Max { // R3: one variant is never on both lists
			min = *in.Max
		}
	}
	if hasMin {
		l.Min = &min
	}
	target := need(in.LeadDays + in.CoverDays + in.SafetyDays)
	if hasMin && target < min {
		target = min
	}
	if in.Max != nil && target > *in.Max {
		target = *in.Max
	}
	l.Target = target
	onHand := in.Stock
	if onHand < 0 {
		onHand = 0
	}
	if s := target - onHand - in.InTransit - in.Outstanding; s > 0 {
		l.Saran = s
	}
	l.Low = hasMin && in.Stock <= min
	if in.Max != nil && in.Stock > *in.Max {
		l.Over = in.Stock - *in.Max
	}
	return l
}
