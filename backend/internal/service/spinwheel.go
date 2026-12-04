package service

import (
	"encoding/json"
	"fmt"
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
