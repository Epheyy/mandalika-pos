package service

import (
	"bytes"
	"encoding/json"
	"math"
	"math/rand"
	"os"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Random carts and promotions from a fixed seed, priced by this engine and stored in
// testdata/promo_random_golden.json (one case per line). POS promoRandomParity.test.ts reads the same
// file, so both engines must agree on total, discount per promotion, the allocator's components and
// the share per line.
//
//	UPDATE_GOLDEN=1        rewrite the file from this engine
//	PROMO_RANDOM_CASES=n   number of cases (with UPDATE_GOLDEN)
//	PROMO_RANDOM_FILE=path another file (also read by the TypeScript test)
const (
	randomGoldenFile  = "testdata/promo_random_golden.json"
	randomGoldenSeed  = 20261225
	randomGoldenCases = 150
)

type randomLine struct {
	ProductID   string  `json:"productId"`
	VariantSize string  `json:"variantSize"`
	Price       float64 `json:"price"`
	Quantity    int     `json:"quantity"`
	Subtotal    float64 `json:"subtotal"`
	BundleGroup int     `json:"bundleGroup,omitempty"`
	IsReward    bool    `json:"isReward,omitempty"`
}

type randomPromo struct {
	ID                    string        `json:"id"`
	Type                  string        `json:"type"`
	Value                 float64       `json:"value"`
	Combinable            bool          `json:"combinable"`
	ApplicableProductIDs  []string      `json:"applicableProductIds,omitempty"`
	ApplicableVariantKeys []string      `json:"applicableVariantKeys,omitempty"`
	BXGYConfig            *BXGYConfig   `json:"bxgyConfig,omitempty"`
	TieredConfig          *TieredConfig `json:"tieredConfig,omitempty"`
}

type randomComponent struct {
	Amount   int64 `json:"amount"`
	Eligible []int `json:"eligible"` // null (every line) differs from an empty list (no line)
}

type randomResult struct {
	PerPromo       []float64         `json:"perPromo"`
	DiscountAmount float64           `json:"discountAmount"`
	Total          float64           `json:"total"`
	Components     []randomComponent `json:"components"`
	Nets           []int64           `json:"nets"` // null when no allocation exists
}

type randomCase struct {
	Cart       []randomLine  `json:"cart"`
	Promotions []randomPromo `json:"promotions"`
	Manual     struct {
		Type  string  `json:"type"`
		Value float64 `json:"value"`
	} `json:"manual"`
	Settings struct {
		TaxEnabled      bool    `json:"taxEnabled"`
		TaxRate         float64 `json:"taxRate"`
		RoundingEnabled bool    `json:"roundingEnabled"`
		RoundingType    string  `json:"roundingType"`
	} `json:"settings"`
	Expected randomResult `json:"expected"`
}

func pickOne[T any](r *rand.Rand, v []T) T { return v[r.Intn(len(v))] }

// someOf is 1-2 distinct values, in the order they were drawn.
func someOf(r *rand.Rand, v []string) []string {
	p := r.Perm(len(v))
	out := []string{}
	for _, i := range p[:1+r.Intn(2)] {
		out = append(out, v[i])
	}
	return out
}

func newRandomCase(r *rand.Rand) randomCase {
	products, sizes := []string{"A", "B", "C"}, []string{"10ml", "50ml"}
	prices := []float64{10000, 45500, 99999, 100000, 150001}
	var c randomCase
	for range 1 + r.Intn(6) {
		l := randomLine{ProductID: pickOne(r, products), VariantSize: pickOne(r, sizes), Price: pickOne(r, prices), Quantity: 1 + r.Intn(4)}
		if r.Intn(4) == 0 {
			l.IsReward = true
			l.Price = pickOne(r, []float64{0, math.Round(l.Price / 2)})
		}
		l.Subtotal = l.Price * float64(l.Quantity)
		c.Cart = append(c.Cart, l)
	}
	if r.Intn(100) < 15 {
		for range 3 {
			price := pickOne(r, prices)
			c.Cart = append(c.Cart, randomLine{ProductID: pickOne(r, products), VariantSize: pickOne(r, sizes), Price: price, Quantity: 1, Subtotal: price, BundleGroup: 1})
		}
	}
	var sizeKeys []string
	for _, p := range products {
		for _, s := range sizes {
			sizeKeys = append(sizeKeys, p+"|"+s)
		}
	}
	for n := range 1 + r.Intn(3) {
		p := randomPromo{ID: "p" + strconv.Itoa(n+1), Combinable: true,
			Type: pickOne(r, []string{"percentage", "fixed", "bogo", "buy_x_get_y", "tiered"})}
		switch p.Type {
		case "percentage":
			p.Value = pickOne(r, []float64{5, 7.5, 10, 25, 50, 100})
		case "fixed":
			p.Value = float64(1000 + r.Intn(399001))
		case "buy_x_get_y":
			cfg := &BXGYConfig{BuyQuantity: 1 + r.Intn(3), GetQuantity: 1 + r.Intn(2), BuyProductIDs: []string{}, GetProductIDs: []string{},
				GetDiscountKind: DiscountPercentage, GetDiscountValue: pickOne(r, []float64{50, 100}), MaxApplications: r.Intn(3)}
			if r.Intn(3) == 0 {
				cfg.GetDiscountKind, cfg.GetDiscountValue = DiscountFixed, pickOne(r, []float64{20000, 200000})
			}
			if r.Intn(2) == 0 {
				cfg.BuyProductIDs = someOf(r, append(slices.Clone(products), sizeKeys...))
			}
			p.BXGYConfig = cfg
		case "tiered":
			p.TieredConfig = &TieredConfig{Tiers: []Tier{
				{MinSubtotal: 100000, Kind: DiscountPercentage, Value: 5},
				{MinSubtotal: 400000, Kind: DiscountFixed, Value: float64(10000 + r.Intn(90000))},
			}}
		}
		if p.Type == "percentage" || p.Type == "fixed" || p.Type == "bogo" {
			scope := r.Intn(5) // none, products, sizes with "::", sizes with "|", both
			if scope == 1 || scope == 4 {
				p.ApplicableProductIDs = someOf(r, products)
			}
			if scope >= 2 {
				p.ApplicableVariantKeys = someOf(r, sizeKeys)
				if scope != 3 {
					for i, k := range p.ApplicableVariantKeys {
						p.ApplicableVariantKeys[i] = strings.Replace(k, "|", "::", 1)
					}
				}
			}
		}
		c.Promotions = append(c.Promotions, p)
	}
	c.Manual.Type = "fixed"
	if r.Intn(5) == 0 {
		c.Manual.Type, c.Manual.Value = pickOne(r, []string{"fixed", "percentage"}), pickOne(r, []float64{5, 10, 33})
		if c.Manual.Type == "fixed" {
			c.Manual.Value *= 1000
		}
	}
	c.Settings.RoundingType = "none"
	if r.Intn(5) == 0 {
		c.Settings.TaxEnabled, c.Settings.TaxRate = true, 11
	}
	if r.Intn(5) == 0 {
		c.Settings.RoundingEnabled, c.Settings.RoundingType = true, pickOne(r, []string{"nearest_500", "nearest_1000"})
	}
	return c
}

func (c randomCase) pricing() PricingInput {
	in := PricingInput{
		ManualDiscount: c.Manual.Value, ManualKind: DiscountKind(c.Manual.Type),
		TaxEnabled: c.Settings.TaxEnabled, TaxRate: c.Settings.TaxRate,
		RoundingEnabled: c.Settings.RoundingEnabled, RoundingType: c.Settings.RoundingType,
	}
	for _, l := range c.Cart {
		in.Items = append(in.Items, LineItem{ProductID: l.ProductID, VariantSize: l.VariantSize, Price: l.Price, Quantity: l.Quantity,
			Subtotal: l.Subtotal, InBundle: l.BundleGroup > 0, IsReward: l.IsReward})
	}
	for _, p := range c.Promotions {
		in.Promos = append(in.Promos, PromoSpec{ID: p.ID, Kind: DiscountKind(p.Type), Value: p.Value, IsBOGO: p.Type == "bogo",
			ApplicableProductIDs: p.ApplicableProductIDs, ApplicableVariantKeys: p.ApplicableVariantKeys, BXGY: p.BXGYConfig, Tiered: p.TieredConfig})
	}
	return in
}

func (c randomCase) result() randomResult {
	in := c.pricing()
	res := Compute(in)
	out := randomResult{PerPromo: []float64{}, DiscountAmount: res.DiscountAmount, Total: res.Total, Components: []randomComponent{}}
	for i := range in.Promos {
		out.PerPromo = append(out.PerPromo, calcPromotionDiscount(&in.Promos[i], in.Items, res.Subtotal))
	}
	for _, comp := range DiscountComponents(in) {
		out.Components = append(out.Components, randomComponent{Amount: comp.Amount, Eligible: comp.Eligible})
	}
	items := make([]OrderItem, len(in.Items))
	for i := range items {
		items[i].payloadLine = i
	}
	if lines, ok := allocateOrderLines(items, in, res.Total); ok {
		for _, l := range lines {
			out.Nets = append(out.Nets, l.net)
		}
	}
	return out
}

// Both engines could be wrong in the same way, so agreement alone proves nothing. These rules are
// written out here on their own, without the engine's line filters.
func checkRandomProperties(t *testing.T, n int, c randomCase, got randomResult) {
	t.Helper()
	in := c.pricing()
	var sub float64
	for _, l := range c.Cart {
		sub += l.Subtotal
	}
	listed := func(p randomPromo, l randomLine) bool {
		if l.BundleGroup > 0 {
			return false
		}
		if len(p.ApplicableVariantKeys) > 0 {
			for _, k := range p.ApplicableVariantKeys {
				if strings.Replace(k, "::", "|", 1) == l.ProductID+"|"+l.VariantSize {
					return true
				}
			}
			return false
		}
		return slices.Contains(p.ApplicableProductIDs, l.ProductID)
	}
	noGifts := func() []LineItem {
		var out []LineItem
		for _, l := range in.Items {
			if !l.IsReward {
				out = append(out, l)
			}
		}
		return out
	}()
	for i, p := range c.Promotions {
		limited := p.Type != "buy_x_get_y" && p.Type != "tiered" && len(p.ApplicableProductIDs)+len(p.ApplicableVariantKeys) > 0
		if p.Type == "bogo" || p.Type == "buy_x_get_y" {
			if without := calcPromotionDiscount(&in.Promos[i], noGifts, sub); without != got.PerPromo[i] {
				t.Errorf("case %d %s: %v with gift lines, %v without them", n, p.ID, got.PerPromo[i], without)
			}
		}
		if !limited {
			continue
		}
		var matching float64
		var only []LineItem
		for k, l := range c.Cart {
			if listed(p, l) {
				matching += l.Subtotal
				only = append(only, in.Items[k])
			}
		}
		if got.PerPromo[i] > matching {
			t.Errorf("case %d %s: takes %v from lines worth %v", n, p.ID, got.PerPromo[i], matching)
		}
		if len(p.ApplicableVariantKeys) > 0 {
			open := in.Promos[i]
			open.ApplicableProductIDs, open.ApplicableVariantKeys = nil, nil
			if want := calcPromotionDiscount(&open, only, matching); want != got.PerPromo[i] {
				t.Errorf("case %d %s: %v limited to sizes, %v on a cart of only those lines", n, p.ID, got.PerPromo[i], want)
			}
		}
		if len(c.Promotions) == 1 && c.Manual.Value == 0 && !c.Settings.TaxEnabled && !c.Settings.RoundingEnabled && got.Nets != nil {
			for k, l := range c.Cart {
				// A limited BOGO leaves gift lines out as well.
				outside := !listed(p, l) || (p.Type == "bogo" && l.IsReward)
				if outside && got.Nets[k] != int64(l.Subtotal) {
					t.Errorf("case %d: line %d is outside the promotion, net %d of %v", n, k, got.Nets[k], l.Subtotal)
				}
			}
		}
	}
	if got.Nets != nil {
		var sum int64
		for _, v := range got.Nets {
			sum += v
		}
		if sum != int64(got.Total) {
			t.Errorf("case %d: nets add up to %d, total %v", n, sum, got.Total)
		}
	}
}

func TestPromoRandomGolden(t *testing.T) {
	path := os.Getenv("PROMO_RANDOM_FILE")
	if path == "" {
		path = randomGoldenFile
	}
	update := os.Getenv("UPDATE_GOLDEN") == "1"
	count := randomGoldenCases
	if v := os.Getenv("PROMO_RANDOM_CASES"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			t.Fatal(err)
		}
		count = n
	}
	r := rand.New(rand.NewSource(randomGoldenSeed))
	cases := make([]randomCase, count)
	lines := make([]string, count)
	for i := range cases {
		cases[i] = newRandomCase(r)
		cases[i].Expected = cases[i].result()
		raw, err := json.Marshal(cases[i])
		if err != nil {
			t.Fatal(err)
		}
		lines[i] = string(raw)
		checkRandomProperties(t, i, cases[i], cases[i].Expected)
		if t.Failed() {
			t.Fatalf("case %d: %s", i, raw)
		}
	}
	if update {
		if err := os.WriteFile(path, []byte("[\n"+strings.Join(lines, ",\n")+"\n]\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var stored []randomCase
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&stored); err != nil {
		t.Fatal(err)
	}
	if len(stored) != count {
		t.Fatalf("%s holds %d cases, want %d", path, len(stored), count)
	}
	for i, c := range stored {
		if got := c.result(); !reflect.DeepEqual(got, c.Expected) {
			t.Fatalf("case %d: got %+v want %+v", i, got, c.Expected)
		}
	}
}
