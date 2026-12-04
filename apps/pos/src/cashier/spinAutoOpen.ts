import type { components } from '@mandalika/api'
import type { CashierState } from './state/cashierReducer'
import type { AutoPromoContext } from './autoPromos'
import { isEffectivelyCombinable } from './promoEligibility'
import { validatePromo } from './promoValidate'
import { spinWheelSpins } from './spinWheel'
import { autoSetWouldChange } from './autoPromoRun'
import { planPromotionFulfillment } from './promotionFulfillment'

type Promotion = components['schemas']['Promotion']
type Product = components['schemas']['Product']

const byAge = (a: Promotion, b: Promotion): number =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/**
 * The spin promo whose pop-up should open by itself now, or null. Pure.
 * Opens once per spin count: `spinAutoOpened` remembers the count already shown, so closing the pop-up without
 * picks never reopens it until the cart earns more spins. A non-combinable discount or code in the cart holds it back.
 */
export function spinAutoOpenTarget(
  state: CashierState, promotions: readonly Promotion[], ctx: AutoPromoContext,
): { promotionId: string; spins: number } | null {
  const exclusive = state.appliedPromotions.some((p) => !isEffectivelyCombinable(p)) || state.appliedPromoCodes.some((c) => !c.combinable)
  if (exclusive) return null
  const subtotal = state.cart.reduce((n, c) => n + c.subtotal, 0)
  const evalCtx = {
    now: ctx.now, outletId: ctx.outletId, timezone: ctx.timezone, subtotal,
    hasCustomer: state.selectedCustomer != null, customerId: state.selectedCustomer?.id,
  }
  for (const promo of promotions.filter((p) => p.type === 'spin_wheel' && p.isActive && p.autoApply === true && !p.codeOnly).sort(byAge)) {
    if (validatePromo(promo, evalCtx).length > 0) continue
    const spins = spinWheelSpins(promo, state.cart, subtotal)
    if (spins >= 1 && spins > Math.max(state.spinAnswered[promo.id] ?? 0, state.spinAutoOpened[promo.id] ?? 0)) {
      return { promotionId: promo.id, spins }
    }
  }
  return null
}

/**
 * The target the screen may act on now: only once the auto reconcile has settled (else a promo it is about to install,
 * e.g. a non-combinable one, would be evicted by the prize confirm), no other adjustment panel is open, and the spin
 * actually offers a picker (a spin with no usable prize opens an empty sheet and must not be recorded).
 */
export function spinAutoOpenReady(
  state: CashierState, promotions: readonly Promotion[], products: readonly Product[], ctx: AutoPromoContext,
): { promotionId: string; spins: number } | null {
  if (state.activeAdjustment !== null) return null
  const target = spinAutoOpenTarget(state, promotions, ctx)
  if (!target) return null
  if (autoSetWouldChange(state, { promotions, products, ctx })) return null
  const promotion = promotions.find((p) => p.id === target.promotionId)
  if (!promotion) return null
  const plan = planPromotionFulfillment(state, { kind: 'direct', promotion }, [...products])
  return plan.kind === 'bxgy-picker' ? target : null
}
