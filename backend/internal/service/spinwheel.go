package service

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/write"
)

// DiscountSpinWheel ("Spin Wheel") grants prize spins for completed bundles. It never discounts
// the cart: prizes are Rp0 reward lines, so the promo adds 0 to the additive stack.
const DiscountSpinWheel DiscountKind = "spin_wheel"

// SpinWheelPrize is one wheel segment: an exact (product, variant size) pair.
type SpinWheelPrize struct {
	ProductID   string `json:"productId"`
	VariantSize string `json:"variantSize"`
}

// SpinWheelConfig is promotions.spin_wheel_config.
type SpinWheelConfig struct {
	BundlesPerSpin int              `json:"bundlesPerSpin"`
	Prizes         []SpinWheelPrize `json:"prizes"`
}

// parseSpinWheelConfig unmarshals the spin_wheel_config jsonb. nil/empty/"null" -> (nil, nil).
func parseSpinWheelConfig(raw []byte) (*SpinWheelConfig, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var c SpinWheelConfig
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, fmt.Errorf("parse spin_wheel_config: %w", err)
	}
	return &c, nil
}

// countSaleBundles counts distinct bundle groups among the sale's paid lines (reward lines,
// such as an earlier spin's prize, never count).
func countSaleBundles(items []OrderItem) int {
	groups := map[int]struct{}{}
	for _, it := range items {
		if it.IsReward || it.BundleGroup <= 0 {
			continue
		}
		groups[it.BundleGroup] = struct{}{}
	}
	return len(groups)
}

// spinWheelSpins is the number of spins earned: bundles/BundlesPerSpin, or 0 when the config is
// missing/invalid or the (positive) minimum purchase is not met by subtotal.
func spinWheelSpins(cfg *SpinWheelConfig, minPurchase *float64, subtotal float64, bundles int) int {
	if cfg == nil || cfg.BundlesPerSpin < 1 {
		return 0
	}
	if minPurchase != nil && *minPurchase > 0 && subtotal < *minPurchase {
		return 0
	}
	return bundles / cfg.BundlesPerSpin
}

// spinPrizeAllowed reports whether (productID, size) is exactly one of the wheel's prizes.
func spinPrizeAllowed(cfg *SpinWheelConfig, productID, size string) bool {
	if cfg == nil {
		return false
	}
	for _, p := range cfg.Prizes {
		if p.ProductID == productID && p.VariantSize == size {
			return true
		}
	}
	return false
}

// effectiveCombinable is the combinability flag the gate sees: a spin wheel always stacks.
func effectiveCombinable(kind DiscountKind, stored bool) bool {
	return stored || kind == DiscountSpinWheel
}

// markSpinWheelLines sets it.spinPrize on every IsReward line whose RewardPromotionID names a
// promotions row of type spin_wheel, active or not (an inactive promo must still reach
// resolveSpinWheelLines, which flags it). One query; the id is compared as text so a malformed
// client id never raises 22P02.
func markSpinWheelLines(ctx context.Context, tx pgx.Tx, items []OrderItem) error {
	var ids []string
	seen := map[string]bool{}
	for _, it := range items {
		if it.IsReward && it.RewardPromotionID != "" && !seen[it.RewardPromotionID] {
			seen[it.RewardPromotionID] = true
			ids = append(ids, it.RewardPromotionID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM promotions WHERE id::text = ANY($1) AND type = 'spin_wheel'`, ids)
	if err != nil {
		return fmt.Errorf("mark spin wheel lines: %w", err)
	}
	defer rows.Close()
	spin := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return fmt.Errorf("mark spin wheel lines: %w", err)
		}
		spin[id] = true
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("mark spin wheel lines: %w", err)
	}
	for i := range items {
		items[i].spinPrize = items[i].IsReward && spin[items[i].RewardPromotionID]
	}
	return nil
}

// rewardPromotionColumn is the order_items.reward_promotion_id value: the promo only for a reward
// line the server tied to it (a spin prize, or a BXGY/bundle line it honoured), else NULL.
func (it OrderItem) rewardPromotionColumn() any {
	if it.IsReward && (it.spinPrize || it.rewardPromoOK) {
		return nullStr(it.RewardPromotionID)
	}
	return nil
}

// resolveSpinWheelLines validates spin prize lines AFTER resolveSetBundles (it counts the bundle
// groups that step kept). ec carries the minimum-spend subtotal (prize lines already left out).
// A valid prize is forced to Rp0 and gets one grant per unit. Invalid: online -> 422
// (reward_invalid); offline -> the line is kept at its client price (the customer took it) with
// its refund group and grants (R3), and the sale is flagged spin_wheel_invalid.
func (s *OrderService) resolveSpinWheelLines(ctx context.Context, tx pgx.Tx, in *CreateOrderInput, ec PromoEvalContext) ([]write.RewardGrantRow, string, error) {
	type wheel struct {
		spins int
		cfg   *SpinWheelConfig
	}
	wheels := map[string]wheel{}
	honoured := map[string]int{}
	wheelOf := func(promoID string) (wheel, error) {
		if w, ok := wheels[promoID]; ok {
			return w, nil
		}
		spec, _, _, vio, found, err := s.loadPromoSpec(ctx, tx, promoID, ec)
		if err != nil {
			return wheel{}, err
		}
		var w wheel
		if found && len(vio) == 0 && spec.SpinWheel != nil {
			w = wheel{spins: spinWheelSpins(spec.SpinWheel, nil, 0, countSaleBundles(in.Items)), cfg: spec.SpinWheel}
		}
		wheels[promoID] = w
		return w, nil
	}

	var grants []write.RewardGrantRow
	warn := ""
	for i := range in.Items {
		it := &in.Items[i]
		if !it.spinPrize {
			continue
		}
		w, err := wheelOf(it.RewardPromotionID)
		if err != nil {
			return nil, "", err
		}
		cat, err := loadRewardCatalog(ctx, tx, in.OutletID, it.ProductID, it.VariantSize)
		if err != nil {
			return nil, "", err
		}
		valid := cat.found && it.Quantity > 0 && honoured[it.RewardPromotionID]+it.Quantity <= w.spins &&
			spinPrizeAllowed(w.cfg, it.ProductID, it.VariantSize)
		it.group = &refundGroupInfo{kind: "spin", promoID: it.RewardPromotionID}
		if valid {
			honoured[it.RewardPromotionID] += it.Quantity
			it.Price, it.Subtotal = 0, 0
			for range it.Quantity {
				grants = append(grants, write.RewardGrantRow{
					PromotionID: it.RewardPromotionID, ProductID: it.ProductID,
					ProductName: cat.name, VariantSize: it.VariantSize,
					FullPrice: cat.fullPrice, RewardPrice: 0, RewardValue: cat.fullPrice,
				})
			}
			continue
		}
		if !in.Offline {
			return nil, "", &ErrDiscountRejected{Violations: []PromoViolation{ViolationRewardInvalid}}
		}
		slog.Warn("keeping unvalidated spin wheel prize line (offline)",
			"promotion_id", it.RewardPromotionID, "product_id", it.ProductID, "variant_size", it.VariantSize)
		warn = string(ViolationSpinWheelInvalid)
		name, full := it.ProductName, it.Price
		if cat.found {
			name, full = cat.name, cat.fullPrice
		}
		for range max(it.Quantity, 0) {
			grants = append(grants, write.RewardGrantRow{
				PromotionID: it.RewardPromotionID, ProductID: it.ProductID,
				ProductName: name, VariantSize: it.VariantSize,
				FullPrice: full, RewardPrice: it.Price, RewardValue: max(0, full-it.Price),
			})
		}
	}
	return grants, warn, nil
}
