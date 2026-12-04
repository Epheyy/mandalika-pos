import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { calcPromoDiscount } from './pricing'
import { cashierReducer, CASHIER_INITIAL_STATE, type CashierState } from './state/cashierReducer'
import { findInvalidPromos } from './confirmGuard'
import { invalidPhysicalPromotionIds } from './promotionFulfillment'
import { isEffectivelyCombinable, unmetCartPrecondition, unmetPreconditionLabel } from './promoEligibility'
import { countSaleBundles, spinPrizeUnits, spinWheelBundleSpins, spinWheelOptions, spinWheelSpins } from './spinWheel'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
type Product = components['schemas']['Product']

interface GoldenCase {
  name: string
  bundlesPerSpin: number
  minPurchase: number | null
  subtotal: number
  lines: { bundleGroup: number | null; isReward: boolean }[]
  spins: number
}

// Same fixture file is read by Go TestSpinWheelSpinsGolden. Never edit it to match an engine.
const cases = JSON.parse(
  readFileSync(new URL('../../../../backend/internal/service/testdata/spin_wheel_spins_golden.json', import.meta.url), 'utf8'),
) as GoldenCase[]

const line = (id: string, price: number, over: Partial<CartItem> = {}): CartItem => ({
  productId: id, productName: id, variantSize: 'M', price, quantity: 1, subtotal: price, ...over,
})
const spin = (over: Partial<Promotion> = {}, n = 2): Promotion => ({
  id: 'S', name: 'Spin', type: 'spin_wheel', value: 0, isActive: true, createdAt: '', combinable: false,
  spinWheelConfig: { bundlesPerSpin: n, prizes: [{ productId: 'prize', variantSize: 'M' }] }, ...over,
})
const pct = (id: string): Promotion => ({ id, name: id, type: 'percentage', value: 10, isActive: true, createdAt: '', combinable: true })
const bundleLines = (groups: number[]): CartItem[] => groups.map((g) => line(`b${g}`, 100000, { bundleGroup: g }))
const prizeLine = (qty: number): CartItem => line('prize', 0, { isReward: true, rewardPromotionId: 'S', quantity: qty })

describe('spin wheel golden spins', () => {
  it('fixture count is pinned', () => expect(cases).toHaveLength(12))
  it.each(cases)('$name', (c) => {
    const cart = c.lines.map((l, i) => line(`p${i}`, 1000, { isReward: l.isReward, ...(l.bundleGroup == null ? {} : { bundleGroup: l.bundleGroup }) }))
    const promo = spin({ minPurchase: c.minPurchase ?? undefined }, c.bundlesPerSpin)
    expect(spinWheelSpins(promo, cart, c.subtotal)).toBe(c.spins)
  })
})

describe('spin wheel counting', () => {
  it('counts distinct bundle groups on paid lines only', () => {
    expect(countSaleBundles([...bundleLines([1, 1, 2]), line('x', 1, { isReward: true, bundleGroup: 3 })])).toBe(2)
  })
  it('bundle spins ignore minimum spend, spins honour it', () => {
    const cart = bundleLines([1, 2])
    const p = spin({ minPurchase: 500000 })
    expect(spinWheelBundleSpins(p, cart)).toBe(1)
    expect(spinWheelSpins(p, cart, 200000)).toBe(0)
    expect(spinWheelSpins(p, cart, 500000)).toBe(1)
  })
  it('no config gives zero spins', () => {
    expect(spinWheelBundleSpins({ spinWheelConfig: null }, bundleLines([1, 2]))).toBe(0)
  })
  it('sums prize units for one promotion', () => {
    expect(spinPrizeUnits([prizeLine(2), line('a', 1)], 'S')).toBe(2)
    expect(spinPrizeUnits([prizeLine(2)], 'other')).toBe(0)
  })
})

describe('spinWheelOptions', () => {
  const product = (id: string, variants: { size: string; isActive?: boolean }[], isActive = true): Product =>
    ({ id, name: id, isActive, variants: variants.map((v) => ({ size: v.size, price: 100000, stock: 5, sku: '', isActive: v.isActive })) }) as unknown as Product
  it('returns net-0 options in prize order and skips missing or inactive variants', () => {
    const promo = spin({
      spinWheelConfig: { bundlesPerSpin: 2, prizes: [
        { productId: 'b', variantSize: 'M' }, { productId: 'a', variantSize: 'M' },
        { productId: 'a', variantSize: 'L' }, { productId: 'gone', variantSize: 'M' }, { productId: 'c', variantSize: 'M' },
      ] },
    })
    const options = spinWheelOptions(promo, [
      product('a', [{ size: 'M' }, { size: 'L', isActive: false }]), product('b', [{ size: 'M' }]), product('c', [{ size: 'M' }], false),
    ])
    expect(options.map((o) => `${o.productId}/${o.variantSize}`)).toEqual(['b/M', 'a/M'])
    expect(options.every((o) => o.net === 0 && o.fullPrice === 100000)).toBe(true)
  })
})

describe('spin wheel pricing and combinability', () => {
  it('pins Rp0 discount', () => {
    expect(calcPromoDiscount(spin({ value: 50 }), [line('a', 100000)], 100000)).toBe(0)
  })
  it('isEffectivelyCombinable is true for a stored-exclusive spin', () => {
    expect(isEffectivelyCombinable({ type: 'spin_wheel', combinable: false })).toBe(true)
    expect(isEffectivelyCombinable({ type: 'percentage', combinable: false })).toBe(false)
    expect(isEffectivelyCombinable({ type: 'percentage', combinable: true })).toBe(true)
  })
  it('reducer keeps a stored-exclusive spin alongside a combinable promotion, either order', () => {
    for (const order of [[pct('P'), spin()], [spin(), pct('P')]]) {
      const s = order.reduce((st, promotion) => cashierReducer(st, { type: 'APPLY_PROMOTION', promotion }), CASHIER_INITIAL_STATE)
      expect(s.appliedPromotions.map((p) => p.id).sort()).toEqual(['P', 'S'])
    }
  })
  it('still evicts a spin when an exclusive non-spin promotion arrives', () => {
    const excl = { ...pct('X'), combinable: false }
    const s = [spin(), excl].reduce((st, promotion) => cashierReducer(st, { type: 'APPLY_PROMOTION', promotion }), CASHIER_INITIAL_STATE)
    expect(s.appliedPromotions.map((p) => p.id)).toEqual(['X'])
  })
})

describe('spin wheel eligibility gate', () => {
  it('requires one spin from bundles', () => {
    expect(unmetCartPrecondition(spin(), bundleLines([1]), 0)).toBe('spin')
    expect(unmetCartPrecondition(spin(), bundleLines([1, 2]), 0)).toBeNull()
    expect(unmetPreconditionLabel('spin')).toBe('Syarat spin wheel belum terpenuhi')
  })
})

describe('spin wheel guards', () => {
  const stateWith = (cart: CartItem[], promo: Promotion): CashierState => ({ ...CASHIER_INITIAL_STATE, cart, appliedPromotions: [promo] })
  const ctx = { now: new Date('2026-09-20T05:00:00Z'), outletId: 'outlet', hasCustomer: false }
  it('invalidPhysicalPromotionIds flags 2 prize units with 1 spin', () => {
    expect(invalidPhysicalPromotionIds(stateWith([...bundleLines([1, 2]), prizeLine(2)], spin()))).toEqual(['S'])
  })
  it('invalidPhysicalPromotionIds keeps units within spins and spins without units', () => {
    expect(invalidPhysicalPromotionIds(stateWith([...bundleLines([1, 2]), prizeLine(1)], spin()))).toEqual([])
    expect(invalidPhysicalPromotionIds(stateWith(bundleLines([1, 2]), spin()))).toEqual([])
  })
  it('invalidPhysicalPromotionIds flags prizes with no spin left', () => {
    expect(invalidPhysicalPromotionIds(stateWith([...bundleLines([1]), prizeLine(1)], spin()))).toEqual(['S'])
  })
  it('findInvalidPromos drops a spin with prizes when bundles fell to 1', () => {
    const p = spin()
    const drops = findInvalidPromos({ state: stateWith([...bundleLines([1]), prizeLine(1)], p), discountCodes: [], promotions: [p], ctx })
    expect(drops).toEqual([{ kind: 'promotion', id: 'S', name: 'Spin', reason: 'syarat spin wheel belum terpenuhi', stripRewards: true }])
  })
  it('findInvalidPromos keeps a spin with a spin still earned', () => {
    const p = spin()
    expect(findInvalidPromos({ state: stateWith([...bundleLines([1, 2]), prizeLine(1)], p), discountCodes: [], promotions: [p], ctx })).toEqual([])
  })
})
