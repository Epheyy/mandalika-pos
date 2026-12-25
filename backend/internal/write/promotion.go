package write

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/promotionkeys"
)

type BXGYConfigInput struct {
	BuyQuantity      int      `json:"buyQuantity"`
	GetQuantity      int      `json:"getQuantity"`
	BuyProductIDs    []string `json:"buyProductIds"`
	GetProductIDs    []string `json:"getProductIds"`
	GetDiscountKind  string   `json:"getDiscountKind"`
	GetDiscountValue float64  `json:"getDiscountValue"`
	MaxApplications  int      `json:"maxApplications"`
}

type TierInput struct {
	MinSubtotal float64 `json:"minSubtotal"`
	Kind        string  `json:"kind"`
	Value       float64 `json:"value"`
}

type TieredConfigInput struct {
	Tiers []TierInput `json:"tiers"`
}

func validateTiered(c *TieredConfigInput) error {
	if c == nil || len(c.Tiers) == 0 {
		return fmt.Errorf("tieredConfig requires at least one tier")
	}
	seen := map[float64]bool{}
	for _, t := range c.Tiers {
		if t.MinSubtotal < 0 {
			return fmt.Errorf("tier minSubtotal must be >= 0")
		}
		if seen[t.MinSubtotal] {
			return fmt.Errorf("duplicate tier minSubtotal %v", t.MinSubtotal)
		}
		seen[t.MinSubtotal] = true
		switch t.Kind {
		case "percentage":
			if t.Value <= 0 || t.Value > 100 {
				return fmt.Errorf("tier percentage must be 0<v<=100")
			}
		case "fixed":
			if t.Value <= 0 {
				return fmt.Errorf("tier fixed value must be >0")
			}
		default:
			return fmt.Errorf("tier kind must be percentage|fixed")
		}
	}
	return nil
}

type BundleSlotInput struct {
	ProductKeys []string `json:"productKeys"`
	Quantity    int      `json:"quantity"`
}

type BundleConfigInput struct {
	Slots           []BundleSlotInput `json:"slots"`
	BundlePrice     float64           `json:"bundlePrice"`
	MaxApplications int               `json:"maxApplications"`
}

func validateBundle(c *BundleConfigInput) error {
	if c == nil || len(c.Slots) == 0 {
		return fmt.Errorf("bundleConfig requires at least one slot")
	}
	if c.BundlePrice <= 0 {
		return fmt.Errorf("bundle bundlePrice must be > 0")
	}
	if c.MaxApplications < 0 {
		return fmt.Errorf("bundle maxApplications must be >= 0")
	}
	seen := map[string]bool{}
	groups := make([][]string, 0, len(c.Slots))
	for _, s := range c.Slots {
		groups = append(groups, s.ProductKeys)
		if len(s.ProductKeys) == 0 {
			return fmt.Errorf("bundle slot requires at least one productKey")
		}
		if s.Quantity < 1 {
			return fmt.Errorf("bundle slot quantity must be >= 1")
		}
		for _, k := range s.ProductKeys {
			if seen[k] {
				return fmt.Errorf("bundle slots must not overlap on key %q", k)
			}
			seen[k] = true
		}
	}
	if promotionkeys.GroupsOverlap(groups) {
		return fmt.Errorf("bundle slots must not overlap in product/variant coverage")
	}
	return nil
}

func validateBXGY(c *BXGYConfigInput) error {
	if c == nil {
		return fmt.Errorf("bxgyConfig required for buy_x_get_y")
	}
	if c.BuyQuantity < 1 || c.GetQuantity < 1 || c.MaxApplications < 0 {
		return fmt.Errorf("invalid bxgy quantities")
	}
	switch c.GetDiscountKind {
	case "percentage":
		if c.GetDiscountValue <= 0 || c.GetDiscountValue > 100 {
			return fmt.Errorf("bxgy percentage must be 0<v<=100")
		}
	case "fixed":
		if c.GetDiscountValue <= 0 {
			return fmt.Errorf("bxgy fixed value must be >0")
		}
	default:
		return fmt.Errorf("bxgy getDiscountKind must be percentage|fixed")
	}
	for _, g := range c.GetProductIDs {
		for _, b := range c.BuyProductIDs {
			if promotionkeys.Overlap(g, b) {
				return fmt.Errorf("bxgy buy/get sets must not overlap")
			}
		}
	}
	return nil
}

// BundleDiscountConfigInput is the Diskon Bundle config. Empty Lines/Sizes mean "all"; the amount is Promotion.Value.
type BundleDiscountConfigInput struct {
	Kind  string   `json:"kind"`
	Lines []string `json:"lines"`
	Sizes []string `json:"sizes"`
}

var bundleSizeKey = regexp.MustCompile(`^[0-9]+ml$`)

func validateBundleDiscount(value float64, c *BundleDiscountConfigInput) error {
	if c == nil || (c.Kind != "percentage" && c.Kind != "fixed") {
		return fmt.Errorf("Pilih persen atau nominal")
	}
	whole := value == math.Trunc(value)
	if c.Kind == "percentage" && (!whole || value < 1 || value > 99) {
		return fmt.Errorf("Diskon persen harus 1–99")
	}
	if c.Kind == "fixed" && (!whole || value <= 0) {
		return fmt.Errorf("Diskon nominal harus bilangan bulat > 0")
	}
	for _, ln := range c.Lines {
		if !slices.Contains(bundleLineNames, ln) {
			return fmt.Errorf("Lini tidak dikenal: %s", ln)
		}
	}
	for _, sz := range c.Sizes {
		if !bundleSizeKey.MatchString(sz) {
			return fmt.Errorf("Ukuran harus seperti 120ml")
		}
	}
	return nil
}

// SpinWheelPrizeInput is one prize of a Spin Wheel: a product and a size, always given at Rp 0.
type SpinWheelPrizeInput struct {
	ProductID   string `json:"productId"`
	VariantSize string `json:"variantSize"`
}

// SpinWheelConfigInput is the Spin Wheel config: bundles bought per spin and the prize pool.
type SpinWheelConfigInput struct {
	BundlesPerSpin int                   `json:"bundlesPerSpin"`
	Prizes         []SpinWheelPrizeInput `json:"prizes"`
}

func spinWheelRejected(msg string) error { return apperr.New(apperr.Rejected, msg) }

// validateSpinWheel runs whether or not the promotion is active, like buy-X-get-Y.
func validateSpinWheel(p Promotion) error {
	c := p.SpinWheelConfig
	if c == nil {
		return spinWheelRejected("Spin Wheel butuh pengaturan hadiah")
	}
	if c.BundlesPerSpin < 1 || c.BundlesPerSpin > 20 {
		return spinWheelRejected("Bundel per putaran harus 1–20")
	}
	if len(c.Prizes) == 0 {
		return spinWheelRejected("Spin Wheel butuh minimal 1 hadiah")
	}
	seen := map[[2]string]bool{}
	for i, pr := range c.Prizes {
		// Trimmed in place (the slice is shared with the caller), so the duplicate check and the stored config agree.
		pr.ProductID, pr.VariantSize = strings.TrimSpace(pr.ProductID), strings.TrimSpace(pr.VariantSize)
		if pr.ProductID == "" || pr.VariantSize == "" {
			return spinWheelRejected("Hadiah harus produk dan ukuran")
		}
		c.Prizes[i] = pr
		k := [2]string{pr.ProductID, pr.VariantSize}
		if seen[k] {
			return spinWheelRejected("Hadiah spin wheel duplikat")
		}
		seen[k] = true
	}
	if p.CodeOnly {
		return spinWheelRejected("Spin Wheel tidak bisa hanya via kode")
	}
	return nil
}

// defaultCombinable makes an absent combinable true for a bundle_discount promotion (create and update alike), so a
// PUT that omits it never stores NULL, and forces it true for spin_wheel, which is always combinable.
func defaultCombinable(p Promotion) Promotion {
	if (p.Type == "bundle_discount" && p.Combinable == nil) || p.Type == "spin_wheel" {
		yes := true
		p.Combinable = &yes
	}
	return p
}

// validateBundleDiscountPromotion adds the promotion-level rule: both pricing twins test minPurchase against a
// subtotal this very promotion lowers, so the type cannot carry one.
func validateBundleDiscountPromotion(p Promotion) error {
	if err := validateBundleDiscount(p.Value, p.BundleDiscountConfig); err != nil {
		return err
	}
	if p.MinPurchase != nil && *p.MinPurchase > 0 {
		return fmt.Errorf("Diskon Bundle tidak memakai minimal belanja")
	}
	return nil
}

var errAutoApplyCodeOnly = errors.New("Promo otomatis tidak bisa sekaligus hanya via kode")

type Promotion struct {
	Name                   string   `json:"name"`
	Description            string   `json:"description"`
	Type                   string   `json:"type"`
	Value                  float64  `json:"value"`
	MinPurchase            *float64 `json:"minPurchase"`
	ApplicableProductIDs   []string `json:"applicableProductIds"`
	ApplicableVariantKeys  []string `json:"applicableVariantKeys"`
	ApplicableVariantSizes []string `json:"applicableVariantSizes"`
	OutletIDs              []string `json:"outletIds"`
	Combinable             *bool    `json:"combinable"`
	CombinableWith         []string `json:"combinableWith"`
	CodeOnly               bool     `json:"codeOnly"`
	// AutoApply is a pointer: an absent field keeps the stored value on update (a PUT from a client that does
	// not know the field must not switch it off); an explicit false clears it. Create treats nil as false.
	// Turning codeOnly on clears it (UPDATE), so a stale client cannot leave both flags set.
	AutoApply      *bool              `json:"autoApply"`
	ActiveFromHour string             `json:"activeFromHour"`
	ActiveToHour   string             `json:"activeToHour"`
	ActiveDays     []int              `json:"activeDays"`
	IsActive       bool               `json:"isActive"`
	StartDate      string             `json:"startDate"`
	EndDate        string             `json:"endDate"`
	BXGYConfig     *BXGYConfigInput   `json:"bxgyConfig"`
	TieredConfig   *TieredConfigInput `json:"tieredConfig"`
	BundleConfig   *BundleConfigInput `json:"bundleConfig"`
	// BundleDiscountConfig is the Diskon Bundle config (type bundle_discount).
	BundleDiscountConfig *BundleDiscountConfigInput `json:"bundleDiscountConfig"`
	// SpinWheelConfig is the Spin Wheel config (type spin_wheel).
	SpinWheelConfig *SpinWheelConfigInput `json:"spinWheelConfig"`
}

func (r *Repo) CreatePromotion(ctx context.Context, p Promotion) (string, error) {
	if err := validatePromotionBasics(p); err != nil {
		return "", err
	}
	if p.Type == "buy_x_get_y" {
		if err := validateBXGY(p.BXGYConfig); err != nil {
			return "", err
		}
	}
	if p.Type == "tiered" {
		if err := validateTiered(p.TieredConfig); err != nil {
			return "", err
		}
	}
	if p.Type == "bundle" {
		if err := validateBundle(p.BundleConfig); err != nil {
			return "", err
		}
	}
	if p.Type == "bundle_discount" {
		if err := validateBundleDiscountPromotion(p); err != nil {
			return "", err
		}
	}
	if p.Type == "spin_wheel" {
		if err := validateSpinWheel(p); err != nil {
			return "", err
		}
	}
	p = defaultCombinable(p)
	var id string
	err := r.tx(ctx, "promotions", func(t pgx.Tx) error {
		apid, _ := jsonb(p.ApplicableProductIDs)
		avk, _ := jsonb(p.ApplicableVariantKeys)
		avs, _ := jsonb(p.ApplicableVariantSizes)
		oid, _ := jsonb(p.OutletIDs)
		cw, _ := jsonb(p.CombinableWith)
		ad, _ := jsonb(p.ActiveDays)
		var bxgy any
		if p.Type == "buy_x_get_y" && p.BXGYConfig != nil {
			b, _ := jsonb(p.BXGYConfig)
			bxgy = b
		}
		var tiered any
		if p.Type == "tiered" && p.TieredConfig != nil {
			b, _ := jsonb(p.TieredConfig)
			tiered = b
		}
		var bundle any
		if p.Type == "bundle" && p.BundleConfig != nil {
			b, _ := jsonb(p.BundleConfig)
			bundle = b
		}
		var bundleDiscount any
		if p.Type == "bundle_discount" && p.BundleDiscountConfig != nil {
			b, _ := jsonb(p.BundleDiscountConfig)
			bundleDiscount = b
		}
		var spinWheel any
		if p.Type == "spin_wheel" && p.SpinWheelConfig != nil {
			b, _ := jsonb(p.SpinWheelConfig)
			spinWheel = b
		}
		return t.QueryRow(ctx, `
			INSERT INTO promotions (name, description, type, value, min_purchase,
			  applicable_product_ids, applicable_variant_keys,
			  applicable_variant_sizes, outlet_ids, combinable, combinable_with,
			  active_from_hour, active_to_hour, active_days, is_active,
			  start_date, end_date, code_only, bxgy_config, tiered_config, bundle_config, auto_apply, bundle_discount_config, spin_wheel_config)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,COALESCE($22::boolean,false),$23,$24)
			RETURNING id`,
			p.Name, nullStr(p.Description), p.Type, p.Value, p.MinPurchase,
			apid, avk, avs, oid, p.Combinable, cw,
			nullStr(p.ActiveFromHour), nullStr(p.ActiveToHour), ad, p.IsActive,
			nullDate(p.StartDate), nullDate(p.EndDate), p.CodeOnly, bxgy, tiered, bundle, p.AutoApply, bundleDiscount, spinWheel).Scan(&id)
	})
	return id, err
}

// requireNoLinkedCodes refuses turning a promotion into a Spin Wheel while discount codes link to it (spec 8a: spin
// promos are direct only). Lock order: the promotion row FOR NO KEY UPDATE first, then the codes read. checkCodeLink takes
// the same row FOR SHARE before inserting a link, and NO KEY UPDATE conflicts with SHARE, so a link and a retype
// cannot both pass: one waits for the other. NO KEY UPDATE (not UPDATE) leaves KEY SHARE free, so a concurrent
// sale's promo_reward_grants FK check on this promotion is not blocked while an admin saves.
func requireNoLinkedCodes(ctx context.Context, t pgx.Tx, id string) error {
	var one int
	err := t.QueryRow(ctx, `SELECT 1 FROM promotions WHERE id=$1 FOR NO KEY UPDATE`, id).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil // the UPDATE below reports ErrNotFound
	}
	if err != nil {
		return err
	}
	var linked bool
	if err := t.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM discount_codes WHERE promotion_id=$1 AND retired_code_hash IS NULL)`, id).Scan(&linked); err != nil {
		return err
	}
	if linked {
		return spinWheelRejected("Promosi ini tertaut ke kode diskon; lepas tautannya dulu")
	}
	return nil
}

func (r *Repo) UpdatePromotion(ctx context.Context, id string, p Promotion) error {
	if err := validatePromotionBasics(p); err != nil {
		return err
	}
	if p.Type == "buy_x_get_y" {
		if err := validateBXGY(p.BXGYConfig); err != nil {
			return err
		}
	}
	if p.Type == "tiered" {
		if err := validateTiered(p.TieredConfig); err != nil {
			return err
		}
	}
	if p.Type == "bundle" {
		if err := validateBundle(p.BundleConfig); err != nil {
			return err
		}
	}
	if p.Type == "bundle_discount" {
		if err := validateBundleDiscountPromotion(p); err != nil {
			return err
		}
	}
	if p.Type == "spin_wheel" {
		if err := validateSpinWheel(p); err != nil {
			return err
		}
	}
	p = defaultCombinable(p)
	return r.tx(ctx, "promotions", func(t pgx.Tx) error {
		if p.Type == "spin_wheel" {
			if err := requireNoLinkedCodes(ctx, t, id); err != nil {
				return err
			}
		}
		apid, _ := jsonb(p.ApplicableProductIDs)
		avk, _ := jsonb(p.ApplicableVariantKeys)
		avs, _ := jsonb(p.ApplicableVariantSizes)
		oid, _ := jsonb(p.OutletIDs)
		cw, _ := jsonb(p.CombinableWith)
		ad, _ := jsonb(p.ActiveDays)
		var bxgy any
		if p.Type == "buy_x_get_y" && p.BXGYConfig != nil {
			b, _ := jsonb(p.BXGYConfig)
			bxgy = b
		}
		var tiered any
		if p.Type == "tiered" && p.TieredConfig != nil {
			b, _ := jsonb(p.TieredConfig)
			tiered = b
		}
		var bundle any
		if p.Type == "bundle" && p.BundleConfig != nil {
			b, _ := jsonb(p.BundleConfig)
			bundle = b
		}
		var bundleDiscount any
		if p.Type == "bundle_discount" && p.BundleDiscountConfig != nil {
			b, _ := jsonb(p.BundleDiscountConfig)
			bundleDiscount = b
		}
		var spinWheel any
		if p.Type == "spin_wheel" && p.SpinWheelConfig != nil {
			b, _ := jsonb(p.SpinWheelConfig)
			spinWheel = b
		}
		ct, e := t.Exec(ctx, `
			UPDATE promotions SET name=$1, description=$2, type=$3, value=$4,
			  min_purchase=$5, applicable_product_ids=$6, applicable_variant_keys=$7,
			  applicable_variant_sizes=$8, outlet_ids=$9, combinable=$10,
			  combinable_with=$11, active_from_hour=$12, active_to_hour=$13,
			  active_days=$14, is_active=$15, start_date=$16, end_date=$17, code_only=$18,
			  bxgy_config=$19, tiered_config=$20, bundle_config=$21,
			  auto_apply=CASE WHEN $18 THEN false ELSE COALESCE($22::boolean, auto_apply) END,
			  bundle_discount_config=$24, spin_wheel_config=$25, version=version+1
			WHERE id=$23`,
			p.Name, nullStr(p.Description), p.Type, p.Value, p.MinPurchase,
			apid, avk, avs, oid, p.Combinable, cw,
			nullStr(p.ActiveFromHour), nullStr(p.ActiveToHour), ad, p.IsActive,
			nullDate(p.StartDate), nullDate(p.EndDate), p.CodeOnly, bxgy, tiered, bundle, p.AutoApply, id, bundleDiscount, spinWheel)
		if e == nil && ct.RowsAffected() == 0 {
			return ErrNotFound
		}
		return e
	})
}

func (r *Repo) DeletePromotion(ctx context.Context, id string) error {
	return r.delete(ctx, "promotions", "promotions", id)
}

// validateDiscountValue guards the top-level `value` of a plain percentage/fixed promotion or code: it must be
// > 0 and a percentage must be <= 100. Other types (bogo, bxgy, tiered, bundle) carry their numbers in a config
// blob and ignore the top-level value, so it is not checked for them. Validated in the write path only: no DB
// CHECK, since older test rows may hold 0.
func validateDiscountValue(typ string, value float64) error {
	switch typ {
	case "percentage":
		if value <= 0 || value > 100 {
			return fmt.Errorf("percentage value must be > 0 and <= 100")
		}
	case "fixed":
		if value <= 0 {
			return fmt.Errorf("fixed value must be greater than 0")
		}
	}
	return nil
}

// validateDateOrder rejects an end date before the start date (YYYY-MM-DD strings compare correctly as text).
func validateDateOrder(start, end string) error {
	if start != "" && end != "" && end < start {
		return fmt.Errorf("endDate must not be before startDate")
	}
	return nil
}

// An inactive row may be saved as it is (switching an old invalid promotion off from the list resends the whole
// row), so the value/date rules apply to active ones only; the form itself always checks.
func validatePromotionBasics(p Promotion) error {
	// Checked whether or not the promotion is active: a code-only promotion is never offered in the POS panel,
	// so it can never auto-apply, and storing both would be a silent no-op.
	if p.CodeOnly && p.AutoApply != nil && *p.AutoApply {
		return errAutoApplyCodeOnly
	}
	if !p.IsActive {
		return nil
	}
	if err := validateDiscountValue(p.Type, p.Value); err != nil {
		return err
	}
	return validateDateOrder(p.StartDate, p.EndDate)
}
