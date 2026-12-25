import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { cashierReducer, CASHIER_INITIAL_STATE, type CashierState } from './state/cashierReducer'
import type { AppliedPromoCode } from './promoValidate'
import { findInvalidPromos, resolveConfirmGuard } from './confirmGuard'

type Promotion = components['schemas']['Promotion']
type DiscountCode = components['schemas']['DiscountCode']
type CartItem = components['schemas']['CartItem']

const NOW = new Date('2026-09-20T05:00:00Z')
const ctx = { now: NOW, outletId: 'outlet', hasCustomer: false }

const line = (id: string, price: number, quantity = 1): CartItem => ({ productId: id, productName: id, variantSize: 'M', price, quantity, subtotal: price * quantity })
const promo = (id: string, over: Partial<Promotion> = {}): Promotion => ({
  id, name: `Promo ${id}`, type: 'percentage', value: 10, isActive: true, createdAt: '', combinable: true, ...over,
})
const expired = { endDate: '2026-09-01' }
const dcode = (code: string, over: Partial<DiscountCode> = {}): DiscountCode => ({
  id: code, code, type: 'fixed', value: 5000, usageCount: 0, isActive: true, createdAt: '', ...over,
})
const applied = (code: string, combinable = true): AppliedPromoCode => ({ code, value: 5000, type: 'fixed', combinable })
const stateWith = (over: Partial<CashierState>): CashierState => ({ ...CASHIER_INITIAL_STATE, cart: [line('a', 100000)], ...over })
const run = (state: CashierState, promotions: Promotion[] = [], discountCodes: DiscountCode[] = []) =>
  resolveConfirmGuard({ state, promotions, discountCodes, ctx })
const apply = (state: CashierState, actions: ReturnType<typeof run>['actions']) => actions.reduce(cashierReducer, state)

describe('resolveConfirmGuard', () => {
  it('keeps everything when nothing is invalid', () => {
    const p = promo('A')
    const r = run(stateWith({ appliedPromotions: [p] }), [p])
    expect(r.drops).toEqual([])
    expect(r.actions).toEqual([])
    expect(r.clearAll).toBe(false)
  })

  it('one of two combinable promos invalid: only that one is removed', () => {
    const good = promo('GOOD'), bad = promo('BAD', expired)
    const state = stateWith({ appliedPromotions: [good, bad] })
    const r = run(state, [good, bad])
    expect(r.drops.map((d) => d.kind === 'promotion' && d.id)).toEqual(['BAD'])
    expect(r.messages).toEqual(['Promo Promo BAD tidak berlaku lagi (Sudah kadaluarsa). Dihapus dari keranjang; promo lain tetap.'])
    expect(apply(state, r.actions).appliedPromotions.map((p) => p.id)).toEqual(['GOOD'])
    expect(r.clearAll).toBe(false)
  })

  it('the single non-combinable promo invalid: it is removed', () => {
    const bad = promo('SOLO', { ...expired, combinable: false })
    const state = stateWith({ appliedPromotions: [bad] })
    const r = run(state, [bad])
    expect(r.drops).toHaveLength(1)
    expect(apply(state, r.actions).appliedPromotions).toEqual([])
  })

  it('code invalid: only the code is removed, the promo stays', () => {
    const good = promo('GOOD'), codeRow = dcode('OLD', { endDate: '2026-09-01' })
    const state = stateWith({ appliedPromotions: [good], appliedPromoCodes: [applied('OLD')] })
    const r = run(state, [good], [codeRow])
    expect(r.drops).toEqual([{ kind: 'code', code: 'OLD', reason: 'Sudah kadaluarsa' }])
    expect(r.messages[0]).toBe('Kode Promo OLD tidak berlaku lagi (Sudah kadaluarsa). Dihapus dari keranjang; promo lain tetap.')
    const next = apply(state, r.actions)
    expect(next.appliedPromoCodes).toEqual([])
    expect(next.appliedPromotions.map((p) => p.id)).toEqual(['GOOD'])
  })

  it('a code missing from the active catalog is dropped on its own', () => {
    const state = stateWith({ appliedPromoCodes: [applied('GONE'), applied('LIVE')] })
    const r = run(state, [], [dcode('LIVE')])
    expect(r.drops).toEqual([{ kind: 'code', code: 'GONE', reason: 'kode tidak ditemukan' }])
    expect(apply(state, r.actions).appliedPromoCodes.map((c) => c.code)).toEqual(['LIVE'])
  })

  it('same-set BXGY with enough paid units is kept beside a free gift', () => {
    const bxgy = promo('BX', { type: 'buy_x_get_y', value: 0, bxgyConfig: { buyQuantity: 2, getQuantity: 1, getDiscountKind: 'percentage', getDiscountValue: 100 } })
    const gift: CartItem = { ...line('gift', 0), isReward: true }
    const r = run(stateWith({ cart: [line('a', 100000, 3), gift], appliedPromotions: [bxgy] }), [bxgy])
    expect(r.drops).toEqual([])
  })

  it('separate-set BXGY with unmet buy criteria: strips its reward line, keeps the other promo', () => {
    const bxgy = promo('BX', {
      type: 'buy_x_get_y', value: 0,
      bxgyConfig: { buyQuantity: 2, getQuantity: 1, buyProductIds: ['a'], getProductIds: ['gift'], getDiscountKind: 'percentage', getDiscountValue: 100 },
    })
    const other = promo('OK')
    const reward: CartItem = { ...line('gift', 0), isReward: true, rewardPromotionId: 'BX' }
    const state = stateWith({ cart: [line('a', 100000, 1), reward], appliedPromotions: [bxgy, other] })
    const r = run(state, [bxgy, other])
    expect(r.drops).toEqual([expect.objectContaining({ kind: 'promotion', id: 'BX', stripRewards: true })])
    const next = apply(state, r.actions)
    expect(next.cart.some((c) => c.isReward)).toBe(false)
    expect(next.appliedPromotions.map((p) => p.id)).toEqual(['OK'])
  })

  it('second pass: stripping a giveaway lowers the subtotal and drops a min-purchase code once', () => {
    // Paid 100.000 + reward 10.000 = 110.000 satisfies the code at first; the expired BXGY goes,
    // its reward line goes with it, and the code no longer reaches its minimum.
    const bxgy = promo('BX', {
      ...expired, type: 'buy_x_get_y', value: 0,
      bxgyConfig: { buyQuantity: 1, getQuantity: 1, buyProductIds: ['a'], getProductIds: ['gift'], getDiscountKind: 'percentage', getDiscountValue: 50 },
    })
    const reward: CartItem = { ...line('gift', 10000), isReward: true, rewardPromotionId: 'BX' }
    const state = stateWith({ cart: [line('a', 100000), reward], appliedPromotions: [bxgy], appliedPromoCodes: [applied('MIN')] })
    const r = run(state, [bxgy], [dcode('MIN', { minPurchase: 110000 })])
    expect(r.drops.map((d) => (d.kind === 'promotion' ? d.id : d.code))).toEqual(['BX', 'MIN'])
    const next = apply(state, r.actions)
    expect(next.appliedPromotions).toEqual([])
    expect(next.appliedPromoCodes).toEqual([])
    expect(next.cart).toEqual([line('a', 100000)])
  })

  it('a linked code whose promotion is no longer active is dropped alone', () => {
    const linkedCode: AppliedPromoCode = { code: 'LNK', value: 0, type: 'percentage', combinable: true, promotion: { id: 'GONE', type: 'percentage', value: 10, isBOGO: false } }
    const keep = promo('KEEP')
    const state = stateWith({ appliedPromotions: [keep], appliedPromoCodes: [linkedCode] })
    const r = run(state, [keep], [dcode('LNK')])
    expect(r.drops).toEqual([{ kind: 'code', code: 'LNK', reason: 'promo tertaut tidak tersedia' }])
    expect(apply(state, r.actions).appliedPromotions.map((p) => p.id)).toEqual(['KEEP'])
  })

  it('does not report a drop twice across the two passes', () => {
    const bad = promo('BAD', expired)
    const state = stateWith({ appliedPromotions: [bad] })
    expect(findInvalidPromos({ state, promotions: [bad], discountCodes: [], ctx })).toHaveLength(1)
    expect(run(state, [bad]).drops).toHaveLength(1)
  })

  it('flags clearAll when the survivors still break the combinable rule', () => {
    const excl = promo('EXCL', { combinable: false }), other = promo('OTHER')
    const r = run(stateWith({ appliedPromotions: [excl, other] }), [excl, other])
    expect(r.drops).toEqual([])
    expect(r.clearAll).toBe(true)
  })
})

describe('findInvalidPromos: a code linked to a Diskon Bundle', () => {
  it('drops the code when no bundle in the cart matches the linked promotion', () => {
    const bd = promo('bd', { type: 'bundle_discount', value: 10, bundleDiscountConfig: { kind: 'percentage' } } as Partial<Promotion>)
    const state = stateWith({ appliedPromoCodes: [{ ...applied('LINK'), promotion: { id: 'bd', type: 'bundle_discount', value: 10, isBOGO: false } }] })
    const drops = findInvalidPromos({ state, promotions: [bd], discountCodes: [dcode('LINK')], ctx })
    expect(drops).toEqual([{ kind: 'code', code: 'LINK', reason: 'belum ada bundle yang cocok' }])
  })
})
