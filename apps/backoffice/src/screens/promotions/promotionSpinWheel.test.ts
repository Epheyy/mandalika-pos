import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Product, Promotion, PromotionInput } from '@mandalika/api'
import { PromoFormSlideOver } from './PromoFormSlideOver'
import { promoValueLabel } from './promoDisplay'
import { PROMOTION_TYPE } from '../../lib/labels'
import {
  DEFAULT_SPIN_WHEEL, EMPTY_PROMO, PROMO_FIELD, duplicateInput, promotionProblems, promotionToInput, selectPromoType,
  spinPrizeKeys, spinPrizesFromKeys,
} from './promotionForm'

const products = [
  { id: 'p1', name: 'Alpha', variants: [{ size: '30ml' }, { size: '50ml' }] },
  { id: 'p2', name: 'Beta', variants: [{ size: '30ml' }] },
] as unknown as Product[]

const spin = (over: Partial<PromotionInput> = {}): PromotionInput => ({
  ...EMPTY_PROMO, name: 'Spin', type: 'spin_wheel', value: 0, combinable: true,
  spinWheelConfig: { bundlesPerSpin: 2, prizes: [{ productId: 'p1', variantSize: '30ml' }] }, ...over,
})
const messages = (f: PromotionInput) => promotionProblems(f).map((p) => p.message)

const stored = {
  id: 'x', createdAt: '2026-12-04T00:00:00Z', name: 'Spin', type: 'spin_wheel', value: 0, minPurchase: 500000, isActive: true,
  codeOnly: false, autoApply: false, combinable: true,
  spinWheelConfig: { bundlesPerSpin: 3, prizes: [{ productId: 'p1', variantSize: '30ml' }, { productId: 'p2', variantSize: '30ml' }] },
} as unknown as Promotion

describe('Spin Wheel form', () => {
  it('labels the type', () => {
    expect(PROMOTION_TYPE.spin_wheel.label).toBe('Spin Wheel')
  })

  it('promotionToInput and duplicateInput keep the config (duplicate is inactive)', () => {
    expect(promotionToInput(stored).spinWheelConfig).toEqual(stored.spinWheelConfig)
    const dup = duplicateInput(stored)
    expect(dup.spinWheelConfig).toEqual(stored.spinWheelConfig)
    expect(dup.isActive).toBe(false)
  })

  it('a stored spin promo goes through edit-save unchanged', () => {
    const { id: _id, createdAt: _c, ...body } = stored
    expect(promotionToInput(stored)).toEqual({ ...body, autoApply: false, bxgyConfig: null, tieredConfig: null, bundleConfig: null, bundleDiscountConfig: null })
  })

  it('selecting the type seeds {2, []}, combinable on, not code-only, value 0', () => {
    const f = selectPromoType({ ...EMPTY_PROMO, value: 10, codeOnly: true, combinable: false }, 'spin_wheel')
    expect(f.spinWheelConfig).toEqual({ bundlesPerSpin: 2, prizes: [] })
    expect(DEFAULT_SPIN_WHEEL).toEqual({ bundlesPerSpin: 2, prizes: [] })
    expect(f.combinable).toBe(true)
    expect(f.codeOnly).toBe(false)
    expect(f.value).toBe(0)
  })

  it('selecting the type keeps an existing config', () => {
    const cfg = { bundlesPerSpin: 5, prizes: [{ productId: 'p1', variantSize: '30ml' }] }
    expect(selectPromoType(spin({ spinWheelConfig: cfg }), 'spin_wheel').spinWheelConfig).toEqual(cfg)
  })

  it('save needs a prize', () => {
    const f = spin({ spinWheelConfig: { bundlesPerSpin: 2, prizes: [] } })
    expect(promotionProblems(f)).toContainEqual(expect.objectContaining({ fieldId: PROMO_FIELD.products, message: 'Pilih minimal 1 hadiah.' }))
    expect(messages(spin())).toEqual([])
  })

  it('save needs 1-20 bundles per spin', () => {
    const prizes = [{ productId: 'p1', variantSize: '30ml' }]
    for (const n of [0, 21, 1.5, Number.NaN]) {
      expect(promotionProblems(spin({ spinWheelConfig: { bundlesPerSpin: n, prizes } })))
        .toContainEqual(expect.objectContaining({ fieldId: PROMO_FIELD.spinWheel, message: 'Bundel per putaran harus 1–20.' }))
    }
    for (const n of [1, 20]) expect(messages(spin({ spinWheelConfig: { bundlesPerSpin: n, prizes } }))).toEqual([])
  })

  it('a missing config is a problem, not a crash', () => {
    expect(messages(spin({ spinWheelConfig: null }))).toEqual(expect.arrayContaining(['Pilih minimal 1 hadiah.']))
  })

  it('does not ask for a discount value', () => {
    expect(promotionProblems(spin({ value: 0 })).some((p) => p.fieldId === PROMO_FIELD.value)).toBe(false)
  })

  it('spinPrizesFromKeys: one variant key is one prize', () => {
    expect(spinPrizesFromKeys(['p1|50ml'], products)).toEqual([{ productId: 'p1', variantSize: '50ml' }])
  })

  it('spinPrizesFromKeys: a whole product expands to every variant', () => {
    expect(spinPrizesFromKeys(['p1'], products)).toEqual([
      { productId: 'p1', variantSize: '30ml' }, { productId: 'p1', variantSize: '50ml' },
    ])
  })

  it('spinPrizesFromKeys dedupes by product and size', () => {
    expect(spinPrizesFromKeys(['p1|30ml', 'p1', 'p1|30ml'], products)).toEqual([
      { productId: 'p1', variantSize: '30ml' }, { productId: 'p1', variantSize: '50ml' },
    ])
  })

  it('spinPrizesFromKeys skips a product that is not loaded', () => {
    expect(spinPrizesFromKeys(['gone'], products)).toEqual([])
  })

  it('spinPrizeKeys goes back to pid|size', () => {
    expect(spinPrizeKeys([{ productId: 'p1', variantSize: '30ml' }])).toEqual(['p1|30ml'])
    expect(spinPrizeKeys(undefined)).toEqual([])
  })

  it('summary line', () => {
    expect(promoValueLabel(stored)).toBe('Putar tiap 3 bundel · 2 hadiah')
  })
})

describe('Spin Wheel editor', () => {
  const render = (form: PromotionInput) => renderToStaticMarkup(createElement(PromoFormSlideOver, {
    form, setForm: () => undefined, load: 'ready', editing: false, problems: [], products, productsState: 'ready',
    outlets: [], outletsState: 'ready', dirty: false, busy: false, saveBlocked: false, err: '',
    onSave: () => undefined, onClose: () => undefined,
  } as never))

  it('shows the spin fields and hides combinable, code-only and the variant scope', () => {
    const html = render(spin())
    expect(html).toContain('Bundel per putaran')
    expect(html).toContain('Hadiah')
    expect(html).toContain('Minimum Pembelian')
    expect(html).not.toContain('Bisa dikombinasikan')
    expect(html).not.toContain('aria-label="Hanya via kode"')
    expect(html).not.toContain('Varian Spesifik')
    expect(html).not.toContain('Nilai Diskon')
  })

  it('a plain type still shows combinable and code-only', () => {
    const html = render({ ...EMPTY_PROMO, name: 'x', type: 'bogo' })
    expect(html).toContain('Bisa dikombinasikan')
    expect(html).toContain('aria-label="Hanya via kode"')
  })
})
