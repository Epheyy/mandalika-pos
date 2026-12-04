/**
 * Spin Wheel (Roda Hadiah) counting and prize options. TS twin of backend/internal/service/spinwheel.go,
 * pinned by the shared fixture testdata/spin_wheel_spins_golden.json (read by spinWheel.test.ts).
 */

import type { components } from '@mandalika/api'
import type { BXGYRewardOption } from './pricing'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
type Product = components['schemas']['Product']

/** Distinct bundle groups among the paid lines (a prize line never counts). Mirrors Go countSaleBundles. */
export function countSaleBundles(cart: readonly CartItem[]): number {
  const groups = new Set<number>()
  for (const c of cart) {
    const group = c.bundleGroup ?? 0
    if (!c.isReward && group > 0) groups.add(group)
  }
  return groups.size
}

/** Spins earned by bundles alone (minimum spend is checked by validatePromo gating, or spinWheelSpins). */
export function spinWheelBundleSpins(promo: Pick<Promotion, 'spinWheelConfig'>, cart: readonly CartItem[]): number {
  const cfg = promo.spinWheelConfig
  if (!cfg || cfg.bundlesPerSpin < 1) return 0
  return Math.floor(countSaleBundles(cart) / cfg.bundlesPerSpin)
}

/** Spins earned: bundle spins, or 0 when a positive minimum purchase is not met by `subtotal`. Mirrors Go spinWheelSpins. */
export function spinWheelSpins(
  promo: Pick<Promotion, 'spinWheelConfig' | 'minPurchase'>,
  cart: readonly CartItem[],
  subtotal: number,
): number {
  if (promo.minPurchase != null && promo.minPurchase > 0 && subtotal < promo.minPurchase) return 0
  return spinWheelBundleSpins(promo, cart)
}

/** Wheel segments in prize-list order, as net-0 options; missing or inactive products/variants are skipped. */
export function spinWheelOptions(promo: Pick<Promotion, 'spinWheelConfig'>, products: readonly Product[]): BXGYRewardOption[] {
  const options: BXGYRewardOption[] = []
  for (const prize of promo.spinWheelConfig?.prizes ?? []) {
    const product = products.find((p) => p.id === prize.productId)
    const variant = product?.isActive ? product.variants.find((v) => v.size === prize.variantSize && v.isActive !== false) : undefined
    if (!product || !variant) continue
    options.push({ productId: product.id, productName: product.name, variantSize: variant.size, fullPrice: variant.price, net: 0 })
  }
  return options
}

/** Prize units already in the cart for one spin promotion. */
export function spinPrizeUnits(cart: readonly CartItem[], promoId: string): number {
  return cart.filter((c) => c.isReward && c.rewardPromotionId === promoId).reduce((n, c) => n + c.quantity, 0)
}
