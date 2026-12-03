import { describe, expect, it } from 'vitest'
import { dayInZone } from '../../lib/businessDay'
import {
  REASONS_BY_DIRECTION,
  approvalPreview,
  duplicateLineError,
  isBackdated,
  isDraftBackdated,
  isGiftHint,
  lineError,
  needsApproval,
  overStockWarning,
  RETURN_HINT,
  resolveOutletZone,
  returnHint,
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
  it('counts a blank-reason line as non-free (twin of the server)', () => {
    expect(needsApproval(true, [{ reasonCode: 'factory_delivery' }, { reasonCode: '' }])).toBe(true)
  })
})

describe('approvalPreview', () => {
  it('ignores lines with no reason chosen yet', () => {
    expect(approvalPreview(true, [line({ direction: 'in', reasonCode: 'factory_delivery' }), line({ key: 'k2', reasonCode: '' })])).toBe(false)
  })
  it('flags a chosen non-free reason', () => {
    expect(approvalPreview(true, [line({ direction: 'in', reasonCode: 'factory_delivery' }), line({ key: 'k2', reasonCode: 'damaged' })])).toBe(true)
  })
  it('is false with the setting off or no lines', () => {
    expect(approvalPreview(false, [line()])).toBe(false)
    expect(approvalPreview(true, [])).toBe(false)
  })
})

describe('duplicateLineError', () => {
  const dup = 'baris dobel: produk, ukuran, arah dan alasan sama'
  it('flags the same product, size, direction and reason', () => {
    expect(duplicateLineError([line(), line({ key: 'k2' })])).toBe(dup)
  })
  it('allows the same SKU with a different reason, direction or size', () => {
    expect(duplicateLineError([line(), line({ key: 'k2', reasonCode: 'lost' })])).toBeNull()
    expect(duplicateLineError([line(), line({ key: 'k2', direction: 'in', reasonCode: 'found' })])).toBeNull()
    expect(duplicateLineError([line(), line({ key: 'k2', variantSize: '100ml' })])).toBeNull()
  })
  it('ignores lines with no reason yet', () => {
    expect(duplicateLineError([line({ reasonCode: '' }), line({ key: 'k2', reasonCode: '' })])).toBeNull()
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
  it('refuses a line note over 500 characters, counted by character', () => {
    expect(lineError(line({ note: 'a'.repeat(501) }))).toBe('catatan terlalu panjang')
    expect(lineError(line({ note: 'a'.repeat(500) }))).toBeNull()
    expect(lineError(line({ note: '\u{1F600}'.repeat(500) }))).toBeNull()
    expect(lineError(line({ note: '\u{1F600}'.repeat(501) }))).toBe('catatan terlalu panjang')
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
    const input = toInput('  catatan  ', [line({ qty: ' 7 ', note: '  rusak ' })], '2026-12-10')
    expect(input).toEqual({
      note: 'catatan',
      transactionDate: '2026-12-10',
      lines: [
        { productId: '11111111-1111-4111-8111-111111111111', variantSize: '50ml', direction: 'out', qty: 7, reasonCode: 'damaged', note: 'rusak' },
      ],
    })
  })
  it('omits empty notes', () => {
    const input = toInput('  ', [line()], '2026-12-10')
    expect(input.note).toBeUndefined()
    expect(input.lines[0]!.note).toBeUndefined()
  })
})

describe('isBackdated', () => {
  it('is true for a day before today', () => {
    expect(isBackdated('2026-12-08', '2026-12-10')).toBe(true)
  })
  it('is false for today', () => {
    expect(isBackdated('2026-12-10', '2026-12-10')).toBe(false)
  })
})

describe('backdated approval', () => {
  const free = [{ reasonCode: 'factory_delivery' as const }]
  it('makes a document wait even with the setting off and only free reasons', () => {
    expect(needsApproval(false, free, true)).toBe(true)
    expect(needsApproval(false, free, false)).toBe(false)
  })
  it('previews the wait for a backdated document with only factory lines', () => {
    expect(approvalPreview(false, [line({ direction: 'in', reasonCode: 'factory_delivery' })], true)).toBe(true)
    expect(approvalPreview(false, [line({ direction: 'in', reasonCode: 'factory_delivery' })], false)).toBe(false)
  })
})

describe('resolveOutletZone', () => {
  const wita = { id: 'o-wita', timezone: 'Asia/Makassar' as const }
  it('is unknown until the outlets list has loaded', () => {
    expect(resolveOutletZone(undefined, 'o-wita', false)).toBeNull()
  })
  it('reads the zone from the list, not from any switcher context (one-outlet manager at a WITA outlet)', () => {
    expect(resolveOutletZone([wita], 'o-wita', false)).toBe('Asia/Makassar')
  })
  it('falls back to Asia/Jakarta when the load failed or the outlet is not in the list', () => {
    expect(resolveOutletZone(undefined, 'o-wita', true)).toBe('Asia/Jakarta')
    expect(resolveOutletZone([wita], 'other', false)).toBe('Asia/Jakarta')
  })
  it('gives the WITA day at 00:30 WITA, which is still yesterday in Jakarta', () => {
    const now = '2026-12-09T16:30:00Z' // 00:30 on 10 Dec WITA, 23:30 on 9 Dec WIB
    expect(dayInZone(now, resolveOutletZone([wita], 'o-wita', false)!)).toBe('2026-12-10')
    expect(dayInZone(now, 'Asia/Jakarta')).toBe('2026-12-09')
  })
})

describe('isDraftBackdated', () => {
  const now = '2026-12-10T15:30:00Z'
  it('is false while the outlet zone is unknown', () => {
    expect(isDraftBackdated('2026-12-01', null, now)).toBe(false)
  })
  it('is true for a day before today in the outlet zone', () => {
    expect(isDraftBackdated('2026-12-09', 'Asia/Makassar', now)).toBe(true)
  })
  it('is false for today in the outlet zone', () => {
    expect(isDraftBackdated('2026-12-10', 'Asia/Makassar', '2026-12-10T15:30:00Z')).toBe(false)
  })
  it('follows the outlet zone day, not UTC', () => {
    // 16:30Z is 00:30 on the 11th in WITA, but still 23:30 on the 10th in WIB.
    expect(isDraftBackdated('2026-12-10', 'Asia/Makassar', '2026-12-10T16:30:00Z')).toBe(true)
    expect(isDraftBackdated('2026-12-10', 'Asia/Jakarta', '2026-12-10T16:30:00Z')).toBe(false)
  })
})

describe('returnHint', () => {
  it('points damaged and expired write-outs to Retur ke Gudang', () => {
    expect(RETURN_HINT).toBe('Barang dikirim balik ke gudang? Pakai Retur ke Gudang.')
    expect(returnHint('out', 'damaged')).toBe(RETURN_HINT)
    expect(returnHint('out', 'expired')).toBe(RETURN_HINT)
  })
  it('stays silent for other reasons and for stock in', () => {
    expect(returnHint('out', 'lost')).toBeNull()
    expect(returnHint('in', 'other')).toBeNull()
    expect(returnHint('in', 'damaged' as never)).toBeNull()
    expect(returnHint('out', '')).toBeNull()
  })
})
