import { describe, expect, it } from 'vitest'
import {
  buildCheckInBody,
  buildStoreReturnBody,
  checkInLineError,
  checkInRowError,
  checkInNeedsNote,
  lineError,
  type CheckInRow,
  type FormLine,
} from './storeReturnForm'
import { STORE_RETURN_REASONS } from '../../lib/labels/storeReturn'

const line = (over: Partial<FormLine> = {}): FormLine => ({
  productId: 'p1', productName: 'Aroma', variantSize: '30ml', qty: '2', reasonCode: 'overstock', note: '', ...over,
})

describe('reason list', () => {
  it('shows the nine reasons in the spec order with the verbatim labels', () => {
    expect(STORE_RETURN_REASONS.map((r) => [r.code, r.label])).toEqual([
      ['damaged', 'Barang rusak'],
      ['wrong_item', 'Salah kirim'],
      ['wrong_variant', 'Salah varian'],
      ['overstock', 'Overstock'],
      ['not_as_ordered', 'Barang tidak sesuai'],
      ['unsellable', 'Produk tidak layak jual'],
      ['defective', 'Produk cacat'],
      ['near_expiry', 'Mendekati kedaluwarsa'],
      ['other', 'Alasan lainnya'],
    ])
  })
})

describe('lineError', () => {
  it('is null for a good line', () => {
    expect(lineError(line())).toBeNull()
  })
  it('refuses qty 0, empty and non-integers', () => {
    expect(lineError(line({ qty: '0' }))).toBe('Jumlah harus bilangan bulat lebih dari 0.')
    expect(lineError(line({ qty: '' }))).toBe('Jumlah harus bilangan bulat lebih dari 0.')
    expect(lineError(line({ qty: '1.5' }))).toBe('Jumlah harus bilangan bulat lebih dari 0.')
  })
  it('refuses a line with no reason', () => {
    expect(lineError(line({ reasonCode: '' }))).toBe('Alasan retur tidak valid.')
  })
  it('needs a note for Alasan lainnya', () => {
    expect(lineError(line({ reasonCode: 'other', note: '  ' }))).toBe('Alasan lainnya wajib diisi catatan.')
    expect(lineError(line({ reasonCode: 'other', note: 'dus penyok' }))).toBeNull()
  })
})

describe('buildStoreReturnBody', () => {
  it('keeps line order and drops empty notes', () => {
    const body = buildStoreReturnBody({
      warehouseId: 'w1',
      note: '   ',
      lines: [
        line({ productId: 'b', qty: '3', note: ' ' }),
        line({ productId: 'a', qty: '1', reasonCode: 'other', note: ' rusak ' }),
      ],
    })
    expect(body).toEqual({
      warehouseId: 'w1',
      lines: [
        { productId: 'b', variantSize: '30ml', qty: 3, reasonCode: 'overstock' },
        { productId: 'a', variantSize: '30ml', qty: 1, reasonCode: 'other', note: 'rusak' },
      ],
    })
    expect(body).not.toHaveProperty('note')
  })
  it('keeps a document note, trimmed', () => {
    expect(buildStoreReturnBody({ warehouseId: 'w1', note: ' kirim pagi ', lines: [line()] }).note).toBe('kirim pagi')
  })
})

describe('checkInLineError', () => {
  it('wants Baik + Rusak + Hilang to equal the quantity sent', () => {
    expect(checkInLineError(5, { good: 3, damaged: 1, missing: 0 })).toBe('harus sama dengan jumlah dikirim')
    expect(checkInLineError(5, { good: 3, damaged: 1, missing: 1 })).toBeNull()
    expect(checkInLineError(5, { good: 5, damaged: 0, missing: 0 })).toBeNull()
  })
  it('refuses a negative before the sum', () => {
    expect(checkInLineError(5, { good: -1, damaged: 3, missing: 3 })).toBe('tidak boleh negatif')
  })
})

describe('check-in note and body', () => {
  const rows: CheckInRow[] = [
    { lineId: 'l1', sent: 5, good: '5', damaged: '0', missing: '0' },
    { lineId: 'l2', sent: 2, good: '1', damaged: '1', missing: '0' },
  ]
  it('requires explicit whole counts before confirmation, including zeros', () => {
    for (const missing of ['', ' ', '0.0', '0e1', '-1', '99999999999999999999']) {
      expect(checkInRowError({ ...rows[0], missing })).not.toBeNull()
    }
    expect(checkInRowError(rows[0])).toBeNull()
  })
  it('needs a note when any Rusak or Hilang is above zero', () => {
    expect(checkInNeedsNote([rows[0]])).toBe(false)
    expect(checkInNeedsNote(rows)).toBe(true)
    expect(checkInNeedsNote([{ lineId: 'l3', sent: 1, good: '0', damaged: '0', missing: '1' }])).toBe(true)
  })
  it('builds the body with numbers and a trimmed note', () => {
    expect(buildCheckInBody(rows, ' 1 botol pecah ')).toEqual({
      note: '1 botol pecah',
      lines: [
        { lineId: 'l1', goodQty: 5, damagedQty: 0, missingQty: 0 },
        { lineId: 'l2', goodQty: 1, damagedQty: 1, missingQty: 0 },
      ],
    })
  })
  it('leaves the note out when it is blank', () => {
    expect(buildCheckInBody([rows[0]], '  ')).toEqual({ lines: [{ lineId: 'l1', goodQty: 5, damagedQty: 0, missingQty: 0 }] })
  })
})
