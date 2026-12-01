import { describe, expect, it } from 'vitest'
import {
  REASONS_BY_DIRECTION,
  isGiftHint,
  lineError,
  needsApproval,
  overStockWarning,
  toInput,
  totals,
  withDirection,
  type FormLine,
} from './stockIoForm'

const line = (over: Partial<FormLine> = {}): FormLine => ({
  key: 'k1',
  productId: '11111111-1111-4111-8111-111111111111',
  variantSize: '50ml',
  productName: 'Parfum A',
  stockNow: 10,
  direction: 'out',
  qty: '2',
  reasonCode: 'damaged',
  note: '',
  ...over,
})

describe('REASONS_BY_DIRECTION', () => {
  it('lists the in reasons in table order', () => {
    expect(REASONS_BY_DIRECTION.in).toEqual(['factory_delivery', 'warranty', 'found', 'data_entry', 'other'])
  })
  it('lists the out reasons in table order', () => {
    expect(REASONS_BY_DIRECTION.out).toEqual(['damaged', 'expired', 'lost', 'tester_sample', 'gift_promo', 'data_entry', 'other'])
  })
})

describe('needsApproval', () => {
  it('is false when every line is a free reason', () => {
    expect(needsApproval(true, [{ reasonCode: 'factory_delivery' }, { reasonCode: 'warranty' }])).toBe(false)
  })
  it('is true once any other reason is present', () => {
    expect(needsApproval(true, [{ reasonCode: 'factory_delivery' }, { reasonCode: 'warranty' }, { reasonCode: 'found' }])).toBe(true)
  })
  it('is false when the setting is off', () => {
    expect(needsApproval(false, [{ reasonCode: 'damaged' }])).toBe(false)
  })
})

describe('lineError', () => {
  it('accepts a valid line', () => expect(lineError(line())).toBeNull())
  it('refuses qty 0, a fraction and empty', () => {
    expect(lineError(line({ qty: '0' }))).toBe('jumlah harus bilangan bulat lebih dari 0')
    expect(lineError(line({ qty: '1.5' }))).toBe('jumlah harus bilangan bulat lebih dari 0')
    expect(lineError(line({ qty: '' }))).toBe('jumlah harus bilangan bulat lebih dari 0')
  })
  it('refuses a qty above the cap', () => {
    expect(lineError(line({ qty: '1000001' }))).toBe('jumlah melebihi batas maksimum')
    expect(lineError(line({ qty: '1000000' }))).toBeNull()
  })
  it('refuses Lainnya without a note', () => {
    expect(lineError(line({ reasonCode: 'other', note: '  ' }))).toBe('alasan Lainnya wajib diisi catatan')
    expect(lineError(line({ reasonCode: 'other', note: 'rusak kena air' }))).toBeNull()
  })
  it('refuses a missing reason and a reason invalid for the direction', () => {
    expect(lineError(line({ reasonCode: '' }))).toBe('alasan tidak sesuai dengan arah')
    expect(lineError(line({ direction: 'in', reasonCode: 'damaged' }))).toBe('alasan tidak sesuai dengan arah')
  })
})

describe('overStockWarning', () => {
  it('warns for an out line above stock', () => {
    expect(overStockWarning(line({ qty: '5', stockNow: 3 }))).toBe('Qty keluar melebihi stok kini (3). Stok akan minus.')
  })
  it('does not warn within stock or for an in line', () => {
    expect(overStockWarning(line({ qty: '3', stockNow: 3 }))).toBeNull()
    expect(overStockWarning(line({ direction: 'in', reasonCode: 'found', qty: '5', stockNow: 3 }))).toBeNull()
  })
})

describe('isGiftHint', () => {
  it('is true only for an out gift_promo line', () => {
    expect(isGiftHint(line({ reasonCode: 'gift_promo' }))).toBe(true)
    expect(isGiftHint(line())).toBe(false)
  })
})

describe('totals', () => {
  it('sums valid qty per direction and ignores bad qty', () => {
    const lines = [
      line({ qty: '3' }),
      line({ key: 'k2', qty: '4', direction: 'in', reasonCode: 'found' }),
      line({ key: 'k3', qty: 'x' }),
    ]
    expect(totals(lines)).toEqual({ inQty: 4, outQty: 3 })
  })
})

describe('withDirection', () => {
  it('clears a reason invalid for the new direction without mutating', () => {
    const before = line()
    const after = withDirection(before, 'in')
    expect(after.direction).toBe('in')
    expect(after.reasonCode).toBe('')
    expect(before.direction).toBe('out')
    expect(before.reasonCode).toBe('damaged')
  })
  it('keeps a reason valid for both directions', () => {
    expect(withDirection(line({ reasonCode: 'other' }), 'in').reasonCode).toBe('other')
  })
})

describe('toInput', () => {
  it('trims notes and parses qty', () => {
    const input = toInput('  catatan  ', [line({ qty: ' 7 ', note: '  rusak ' })])
    expect(input).toEqual({
      note: 'catatan',
      lines: [
        { productId: '11111111-1111-4111-8111-111111111111', variantSize: '50ml', direction: 'out', qty: 7, reasonCode: 'damaged', note: 'rusak' },
      ],
    })
  })
  it('omits empty notes', () => {
    const input = toInput('  ', [line()])
    expect(input.note).toBeUndefined()
    expect(input.lines[0]!.note).toBeUndefined()
  })
})
