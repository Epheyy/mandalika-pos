import { describe, expect, it } from 'vitest'
import type { StockIoDocument, WarehouseStockRow } from '@mandalika/api'
import { documentSheetRows, printedAtLabel, stockSheetRows, zoneAbbreviation } from './stockSheets'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'

const stock = (over: Partial<WarehouseStockRow>): WarehouseStockRow => ({
  productId: P1,
  productName: 'Parfum A',
  variantSize: '50ml',
  sku: 'SKU-A',
  stock: 7,
  ...over,
})

describe('stockSheetRows', () => {
  const now = '2026-12-02T03:00:00Z'

  it('keeps the view order and maps the last-counted label', () => {
    const rows = [stock({ productId: P2, productName: 'Z', sku: undefined, stock: 0 }), stock({})]
    const last = new Map([[`${P1}|50ml`, '2026-11-30T05:00:00Z']])
    const out = stockSheetRows(rows, last, 'Asia/Jakarta', now)
    expect(out.map((r) => r.product)).toEqual(['Z', 'Parfum A'])
    expect(out[0]).toEqual({ product: 'Z', size: '50ml', sku: '—', stock: 0, lastCounted: 'Belum pernah' })
    expect(out[1]).toEqual({ product: 'Parfum A', size: '50ml', sku: 'SKU-A', stock: 7, lastCounted: '30/11/2026 · 2 hari' })
  })

  it('prints a dash on every row when the last-counted data is unavailable', () => {
    const out = stockSheetRows([stock({}), stock({ productId: P2 })], null, 'Asia/Jakarta', now)
    expect(out.map((r) => r.lastCounted)).toEqual(['—', '—'])
  })

  it('returns no rows for no input', () => {
    expect(stockSheetRows([], new Map(), 'Asia/Jakarta', now)).toEqual([])
  })
})

describe('printedAtLabel', () => {
  it('formats the instant in the outlet zone with its abbreviation', () => {
    expect(printedAtLabel('2026-12-02T03:05:00Z', 'Asia/Jakarta')).toBe('02/12/2026 10:05 WIB')
    expect(printedAtLabel('2026-12-02T03:05:00Z', 'Asia/Makassar')).toBe('02/12/2026 11:05 WITA')
    expect(printedAtLabel('2026-12-02T16:30:00Z', 'Asia/Jayapura')).toBe('03/12/2026 01:30 WIT')
  })

  it('abbreviates the zones and falls back to WIB', () => {
    expect(zoneAbbreviation('Asia/Jayapura')).toBe('WIT')
    expect(zoneAbbreviation('Mars/Base')).toBe('WIB')
  })
})

describe('documentSheetRows', () => {
  it('keeps line order and maps direction and reason labels', () => {
    const doc = {
      lines: [
        { id: 'a', position: 1, productId: P1, productName: 'Parfum A', variantSize: '50ml', sku: 'SKU-A', direction: 'in', qty: 3, reasonCode: 'found', note: 'rak', ledgerKind: 'receipt', liveQty: 1 },
        { id: 'b', position: 2, productId: P2, variantSize: '100ml', direction: 'out', qty: 2, reasonCode: 'damaged', ledgerKind: 'write_off', liveQty: 1 },
      ],
    } as unknown as StockIoDocument
    expect(documentSheetRows(doc)).toEqual([
      { product: 'Parfum A', size: '50ml', sku: 'SKU-A', direction: 'Masuk', reason: 'Ditemukan', qty: 3, note: 'rak' },
      { product: P2, size: '100ml', sku: '—', direction: 'Keluar', reason: 'Rusak', qty: 2, note: '' },
    ])
  })

  it('shows a dash for a line without a reason', () => {
    const doc = { lines: [{ id: 'a', position: 1, productId: P1, productName: 'A', variantSize: '50ml', direction: 'in', qty: 1, reasonCode: undefined }] } as unknown as StockIoDocument
    expect(documentSheetRows(doc)[0].reason).toBe('—')
  })
})
