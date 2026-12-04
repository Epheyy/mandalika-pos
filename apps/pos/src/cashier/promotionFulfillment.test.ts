import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { cashierReducer, CASHIER_INITIAL_STATE, type CashierState } from './state/cashierReducer'
import { planPromotionFulfillment, invalidPhysicalPromotionIds, type PromotionOwner } from './promotionFulfillment'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
type Product = components['schemas']['Product']

const product = (id: string, price: number, stock = 100): Product => ({ id, name: id, brand: 'Fixture', categoryId: '', isFeatured: false, isFavourite: false,
  isActive: true, createdAt: '', variants: [{ size: 'M', price, stock, sku: `fixture-${id}` }] })
const products = [product('prize', 100000), product('prize2', 80000)]
const S = 'spin1'
const spin = (): Promotion => ({
  id: S, name: 'Roda Hadiah', type: 'spin_wheel', value: 0, isActive: true, codeOnly: false, createdAt: '', combinable: true,
  spinWheelConfig: { bundlesPerSpin: 2, prizes: [{ productId: 'prize', variantSize: 'M' }] },
}) as Promotion
const owner = (p: Promotion): PromotionOwner => ({ kind: 'direct', promotion: p })
const bundleLine = (group: number): CartItem => ({ productId: `b${group}`, productName: `b${group}`, variantSize: 'M', price: 100000, quantity: 1,
  subtotal: 100000, bundleGroup: group, isBundle: true })
const cartOf = (bundles: number): CartItem[] => Array.from({ length: bundles }, (_, i) => bundleLine(i + 1))
const withCart = (bundles: number): CashierState => ({ ...CASHIER_INITIAL_STATE, cart: cartOf(bundles) })
const pick = (productId = 'prize') => ({ productId, productName: productId, variantSize: 'M', net: 0 })
const prizeLines = (s: CashierState) => s.cart.filter((c) => c.isReward && c.rewardPromotionId === S)

function applySpin(state: CashierState, picks: ReturnType<typeof pick>[]): CashierState {
  const plan = planPromotionFulfillment(state, owner(spin()), products, { kind: 'bxgy', picks })
  if (plan.kind !== 'ready') throw new Error(`plan ${plan.kind}`)
  return plan.next
}

describe('spin wheel fulfillment plan', () => {
  it('offers the picker for an unapplied spin with 2 spins and 1 option, never auto-ready', () => {
    const plan = planPromotionFulfillment(withCart(4), owner(spin()), products)
    expect(plan).toMatchObject({ kind: 'bxgy-picker', due: 2, spin: { spins: 2, answered: 0 } })
  })
  it('installs one prize line at price 0 and records the spins answered', () => {
    const next = applySpin(withCart(4), [pick()])
    expect(prizeLines(next)).toEqual([expect.objectContaining({ productId: 'prize', quantity: 1, price: 0, subtotal: 0, isReward: true, rewardPromotionId: S })])
    expect(next.spinAnswered[S]).toBe(2)
    expect(next.appliedPromotions.map((p) => p.id)).toEqual([S])
  })
  it('accepts zero picks (Tanpa hadiah): promo installed, no prize line', () => {
    const next = applySpin(withCart(4), [])
    expect(prizeLines(next)).toEqual([])
    expect(next.appliedPromotions.map((p) => p.id)).toEqual([S])
    expect(next.spinAnswered[S]).toBe(2)
  })
  it('refuses more picks than spins due', () => {
    const plan = planPromotionFulfillment(withCart(4), owner(spin()), products, { kind: 'bxgy', picks: [pick(), pick(), pick()] })
    expect(plan.kind).toBe('none')
  })
  it('refuses a pick that is not a prize option', () => {
    const plan = planPromotionFulfillment(withCart(4), owner(spin()), products, { kind: 'bxgy', picks: [pick('prize2')] })
    expect(plan.kind).toBe('none')
  })
  it('plans an extra spin on the applied state and merges the pick into the existing prize line', () => {
    const first = applySpin(withCart(4), [pick()])
    const grown: CashierState = { ...first, cart: [...first.cart, bundleLine(5), bundleLine(6)] }
    const plan = planPromotionFulfillment(grown, owner(spin()), products)
    expect(plan).toMatchObject({ kind: 'bxgy-picker', due: 1, spin: { spins: 3, answered: 2 } })
    const next = applySpin(grown, [pick()])
    expect(prizeLines(next)).toEqual([expect.objectContaining({ productId: 'prize', quantity: 2, price: 0, subtotal: 0 })])
    expect(next.spinAnswered[S]).toBe(3)
    expect(next.appliedPromotions.map((p) => p.id)).toEqual([S])
  })
  it('toggles an applied spin that has no new spins', () => {
    const first = applySpin(withCart(4), [pick()])
    expect(planPromotionFulfillment(first, owner(spin()), products)).toMatchObject({ kind: 'toggle' })
    expect(planPromotionFulfillment(first, owner(spin()), products, { kind: 'bxgy', picks: [pick()] }).kind).toBe('none')
  })
  it('is none with no spins earned', () => {
    expect(planPromotionFulfillment(withCart(1), owner(spin()), products).kind).toBe('none')
  })
  it('REMOVE_PROMOTION clears the prize lines and spinAnswered', () => {
    const removed = cashierReducer(applySpin(withCart(4), [pick()]), { type: 'REMOVE_PROMOTION', id: S })
    expect(prizeLines(removed)).toEqual([])
    expect(removed.spinAnswered).toEqual({})
    expect(removed.appliedPromotions).toEqual([])
  })
  it('SET_CUSTOMER and CART_CLEAR clear spinAnswered', () => {
    const applied = applySpin(withCart(4), [pick()])
    expect(cashierReducer(applied, { type: 'SET_CUSTOMER', customer: null }).spinAnswered).toEqual({})
    expect(cashierReducer(applied, { type: 'CART_CLEAR' }).spinAnswered).toEqual({})
  })
  it('flags the whole spin promo when prize units exceed spins', () => {
    const applied = applySpin(withCart(4), [pick(), pick()])
    expect(invalidPhysicalPromotionIds(applied)).toEqual([])
    expect(invalidPhysicalPromotionIds({ ...applied, cart: applied.cart.filter((c) => c.bundleGroup !== 4 && c.bundleGroup !== 3) })).toEqual([S])
  })
  it('an extra spin at the stock limit: the picker reserves the placed prize and the pick is refused', () => {
    const tight = [product('prize', 100000, 1)]
    const first = planPromotionFulfillment(withCart(4), owner(spin()), tight, { kind: 'bxgy', picks: [pick()] })
    if (first.kind !== 'ready') throw new Error(first.kind)
    const grown: CashierState = { ...first.next, cart: [...first.next.cart, bundleLine(5), bundleLine(6)] }
    expect(planPromotionFulfillment(grown, owner(spin()), tight)).toMatchObject({ kind: 'bxgy-picker', due: 1, reserved: { 'prize|M': 1 } })
    expect(planPromotionFulfillment(grown, owner(spin()), tight, { kind: 'bxgy', picks: [pick()] }).kind).toBe('none')
    expect(planPromotionFulfillment(grown, owner(spin()), tight, { kind: 'bxgy', picks: [] }).kind).toBe('ready')
  })
  it('refuses two picks of a variant with stock 1 on a fresh spin', () => {
    expect(planPromotionFulfillment(withCart(4), owner(spin()), [product('prize', 100000, 1)], { kind: 'bxgy', picks: [pick(), pick()] }).kind).toBe('none')
  })
  it('a spin applied only through a linked code is never converted by tapping it', () => {
    const viaCode = (bundles: number): CashierState => {
      const applied = applySpin(withCart(4), [pick()])
      return { ...applied, appliedPromotions: [], appliedPromoCodes: [{ code: 'C', promotion: spin(), combinable: true } as never],
        cart: [...applied.cart, ...cartOf(bundles).slice(4)] }
    }
    const same = viaCode(4)
    expect(planPromotionFulfillment(same, owner(spin()), products).kind).toBe('none')
    const kept = cashierReducer(same, { type: 'APPLY_FULFILLMENT', owner: owner(spin()), products })
    expect(kept).toBe(same)
    // Extra spins: the picker merges onto the existing prize and the code stays.
    const more = viaCode(6)
    expect(planPromotionFulfillment(more, owner(spin()), products)).toMatchObject({ kind: 'bxgy-picker', due: 1 })
    const merged = cashierReducer(more, { type: 'APPLY_FULFILLMENT', owner: owner(spin()), products, choice: { kind: 'bxgy', picks: [pick()] } })
    expect(merged.appliedPromoCodes.map((c) => c.code)).toEqual(['C'])
    expect(prizeLines(merged)).toEqual([expect.objectContaining({ quantity: 2 })])
    expect(merged.spinAnswered[S]).toBe(3)
  })
  it('replaying stored picks skips the stock cap, an interactive pick at the limit is still refused', () => {
    const empty = [product('prize', 100000, 0)]
    expect(planPromotionFulfillment(withCart(4), owner(spin()), empty, { kind: 'bxgy', picks: [pick()] }).kind).toBe('none')
    expect(planPromotionFulfillment(withCart(4), owner(spin()), empty, { kind: 'bxgy', picks: [pick()] }, { replay: true }).kind).toBe('ready')
    const plan = cashierReducer(withCart(4), { type: 'APPLY_FULFILLMENT', owner: owner(spin()), products: empty, choice: { kind: 'bxgy', picks: [pick()] }, replay: true })
    expect(prizeLines(plan)).toEqual([expect.objectContaining({ quantity: 1 })])
  })
})
