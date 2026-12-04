import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { cashierReducer, CASHIER_INITIAL_STATE, type CashierState } from './state/cashierReducer'
import { planPromotionFulfillment } from './promotionFulfillment'
import { reconcileAutoPromos } from './autoPromos'
import { autoPromptLabel } from './promoCopy'
import { spinAutoOpenReady, spinAutoOpenTarget } from './spinAutoOpen'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
type Product = components['schemas']['Product']

const product = (id: string, price: number): Product => ({ id, name: id, brand: 'Fixture', categoryId: '', isFeatured: false, isFavourite: false,
  isActive: true, createdAt: '', variants: [{ size: 'M', price, stock: 100, sku: `fixture-${id}` }] })
const products = [product('prize', 100000)]
const S = 'spin1'
const ctx = { now: new Date('2026-12-04T05:00:00Z'), outletId: 'o1', timezone: 'Asia/Jakarta' }
const spin = (over: Partial<Promotion> = {}): Promotion => ({
  id: S, name: 'Roda Hadiah', type: 'spin_wheel', value: 0, isActive: true, codeOnly: false, autoApply: true, createdAt: '2026-01-01', combinable: true,
  spinWheelConfig: { bundlesPerSpin: 2, prizes: [{ productId: 'prize', variantSize: 'M' }] }, ...over,
}) as Promotion
const bundleLine = (group: number): CartItem => ({ productId: `b${group}`, productName: `b${group}`, variantSize: 'M', price: 100000, quantity: 1,
  subtotal: 100000, bundleGroup: group, isBundle: true })
const withBundles = (n: number, base: CashierState = CASHIER_INITIAL_STATE): CashierState =>
  ({ ...base, cart: Array.from({ length: n }, (_, i) => bundleLine(i + 1)) })
const target = (s: CashierState, promos: Promotion[] = [spin()]) => spinAutoOpenTarget(s, promos, ctx)
const opened = (s: CashierState, spins: number) => cashierReducer(s, { type: 'SPIN_AUTO_OPENED', promotionId: S, spins })

function confirm(state: CashierState): CashierState {
  const plan = planPromotionFulfillment(state, { kind: 'direct', promotion: spin() }, products, { kind: 'bxgy', picks: [] })
  if (plan.kind !== 'ready') throw new Error(`plan ${plan.kind}`)
  return plan.next
}

describe('spinAutoOpenTarget', () => {
  it('is null with 0 spins', () => expect(target(withBundles(1))).toBeNull())
  it('opens for the first earned spin', () => expect(target(withBundles(2))).toEqual({ promotionId: S, spins: 1 }))
  it('stays closed after the pop-up was opened and closed without picks', () => {
    expect(target(opened(withBundles(2), 1))).toBeNull()
  })
  it('opens again when the cart earns more spins', () => {
    expect(target(withBundles(4, opened(withBundles(2), 1)))).toEqual({ promotionId: S, spins: 2 })
  })
  it('is null once the spins are confirmed', () => {
    const s = confirm(opened(withBundles(4), 2))
    expect(target(s)).toBeNull()
  })
  it('is null when autoApply is off', () => expect(target(withBundles(2), [spin({ autoApply: false })])).toBeNull())
  it('is null for an inactive or code-only promo', () => {
    expect(target(withBundles(2), [spin({ isActive: false })])).toBeNull()
    expect(target(withBundles(2), [spin({ codeOnly: true })])).toBeNull()
  })
  it('is null below the minimum spend', () => expect(target(withBundles(2), [spin({ minPurchase: 500000 })])).toBeNull())
  it('is null when an applied promotion is non-combinable', () => {
    const exclusive = { id: 'x', name: 'X', type: 'percentage', value: 10, isActive: true, codeOnly: false, createdAt: '', combinable: false } as Promotion
    expect(target({ ...withBundles(2), appliedPromotions: [exclusive] })).toBeNull()
  })
  it('is null when an applied code is non-combinable', () => {
    const code = { code: 'ABC', combinable: false } as unknown as CashierState['appliedPromoCodes'][number]
    expect(target({ ...withBundles(2), appliedPromoCodes: [code] })).toBeNull()
  })
  it('picks the oldest candidate first', () => {
    const newer = spin({ id: 'spin2', createdAt: '2026-06-01' })
    const older = spin({ id: 'spin0', createdAt: '2025-01-01' })
    expect(target(withBundles(2), [newer, older])?.promotionId).toBe('spin0')
  })
  it('CART_CLEAR resets the opened record', () => {
    const cleared = cashierReducer(opened(withBundles(2), 1), { type: 'CART_CLEAR' })
    expect(cleared.spinAutoOpened).toEqual({})
    expect(target(withBundles(2, cleared))).toEqual({ promotionId: S, spins: 1 })
  })
})

describe('spin wheel auto prompt', () => {
  const reconcile = (state: CashierState, autoIds: string[] = []) =>
    reconcileAutoPromos({ state, autoPromotionIds: autoIds, dismissedPromotionIds: [], promotions: [spin()], products, ctx })

  it('prompts (spin) for an unapplied auto spin and never installs it as an auto promo', () => {
    const r = reconcile(withBundles(2))
    expect(r.prompts).toEqual([{ promotionId: S, promotionName: 'Roda Hadiah', reason: 'spin' }])
    expect(r.autoPromotionIds).toEqual([])
    expect(r.changed).toBe(false)
    expect(reconcile(r.next).changed).toBe(false)
  })
  it('prompts for an applied spin with spins above answered, and not once answered', () => {
    const answered = confirm(withBundles(2))
    expect(reconcile(answered).prompts).toEqual([])
    const grown = { ...answered, cart: [...answered.cart, bundleLine(3), bundleLine(4)] }
    const r = reconcile(grown)
    expect(r.prompts).toEqual([{ promotionId: S, promotionName: 'Roda Hadiah', reason: 'spin' }])
    expect(r.changed).toBe(false)
    expect(reconcile(r.next).changed).toBe(false)
  })
  it('labels the spin prompt', () => {
    expect(autoPromptLabel({ promotionId: S, promotionName: 'Roda Hadiah', reason: 'spin' })).toBe('Promo Roda Hadiah berlaku · Catat hadiah spin wheel')
  })
})

describe('spinAutoOpenReady (gate)', () => {
  const exclusiveAuto = (): Promotion => ({ id: 'x', name: 'X', type: 'percentage', value: 10, isActive: true, codeOnly: false, autoApply: true,
    createdAt: '2026-01-01', combinable: false, minPurchase: 150000 }) as Promotion
  const ready = (s: CashierState, promos: Promotion[] = [spin()], prods = products) => spinAutoOpenReady(s, promos, prods, ctx)

  it('is null while the reconcile would still install a non-combinable promo, and after it is applied (F13)', () => {
    const promos = [spin(), exclusiveAuto()]
    const s = withBundles(2)
    expect(spinAutoOpenTarget(s, promos, ctx)).toEqual({ promotionId: S, spins: 1 })
    expect(ready(s, promos)).toBeNull()
    const r = reconcileAutoPromos({ state: s, autoPromotionIds: [], dismissedPromotionIds: [], promotions: promos, products, ctx })
    expect(r.autoPromotionIds).toEqual(['x'])
    expect(ready(r.next, promos)).toBeNull()
  })
  it('opens when settled with a picker available', () => {
    expect(ready(withBundles(2))).toEqual({ promotionId: S, spins: 1 })
  })
  it('is null while another adjustment panel is open', () => {
    expect(ready({ ...withBundles(2), activeAdjustment: 'discount' as CashierState['activeAdjustment'] })).toBeNull()
  })
  it('is null when the spin has no usable prize option', () => {
    expect(ready(withBundles(2), [spin()], [])).toBeNull()
  })
})
