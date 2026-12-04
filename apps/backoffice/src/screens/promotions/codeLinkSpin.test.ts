import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Promotion } from '@mandalika/api'
import { CodeFormSlideOver } from './CodeFormSlideOver'
import { DiscountCodeBatchModal } from './DiscountCodeBatchModal'
import { EMPTY_BATCH, EMPTY_CODE, linkablePromotions, staleLinkOption } from './discountCodeForm'

const promos = [
  { id: 'a', type: 'percentage', name: 'Diskon Biasa' },
  { id: 's', type: 'spin_wheel', name: 'Putar Hadiah' },
] as unknown as Promotion[]

describe('code link targets', () => {
  it('linkablePromotions drops Spin Wheel', () => {
    expect(linkablePromotions(promos).map((p) => p.id)).toEqual(['a'])
  })

  it('a code linked to a spin promo gets a labelled, selectable current option', () => {
    expect(staleLinkOption(promos, 's')).toEqual({ id: 's', label: 'Putar Hadiah (Spin Wheel, tidak bisa ditautkan)' })
  })

  it('a link to a promotion missing from the list reads Promosi tertaut; a normal link or none has no extra option', () => {
    expect(staleLinkOption(promos, 'gone')).toEqual({ id: 'gone', label: 'Promosi tertaut' })
    expect(staleLinkOption(promos, 'a')).toBeNull()
    expect(staleLinkOption(promos, undefined)).toBeNull()
  })

  it('the code form never offers a spin promo as a normal option, but keeps the stale link selectable', () => {
    const html = renderToStaticMarkup(createElement(CodeFormSlideOver, {
      editing: true, load: 'ready', loadError: null, form: { ...EMPTY_CODE, code: 'K', promotionId: 's' }, setForm: () => undefined,
      promotions: promos, customerName: '', onCustomerChange: () => undefined, dirty: false, busy: false, err: null,
      problems: [], saveBlocked: false, onSave: () => undefined, onClose: () => undefined,
    }))
    expect(html).toContain('Diskon Biasa')
    expect(html).toContain('Putar Hadiah (Spin Wheel, tidak bisa ditautkan)')
    expect(html.match(/<option value="s"/g)).toHaveLength(1)
  })

  it('the bulk-generation picker does not offer a spin promo', () => {
    const html = renderToStaticMarkup(createElement(DiscountCodeBatchModal, {
      open: true, busy: false, form: EMPTY_BATCH, setForm: () => undefined, promotions: promos, onGenerate: () => undefined, onClose: () => undefined,
    }))
    expect(html).toContain('Diskon Biasa')
    expect(html).not.toContain('Putar Hadiah')
  })
})
