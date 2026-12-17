import { describe, expect, it } from 'vitest'
import type { PeriodCompareReport } from '@mandalika/api'
import {
  change,
  COMPARE_A_LABEL,
  COMPARE_A_ORDER,
  COMPARE_B_LABEL,
  COMPARE_B_ORDER,
  compareFilterSummary,
  comparisonDates,
  comparePresetOf,
  compareRangeA,
  compareRangeB,
  productFooterText,
  kpis,
  outletRows,
  periodDays,
  periodNotes,
  productRows,
  resolveRangeB,
  shiftMonthsClamped,
  toCompareOutletExport,
  toCompareProductExport,
} from './periodCompare'
import { hubDayFallbacks } from './peakHours'
import { dateRangeError } from './reportFilters'

const report: PeriodCompareReport = {
  a: { dateFrom: '2026-11-23', dateTo: '2026-11-29', netSales: 320000, transactions: 3, itemsSold: 6 },
  b: { dateFrom: '2026-11-16', dateTo: '2026-11-22', netSales: 210000, transactions: 2, itemsSold: 4 },
  outlets: [
    { outletId: 'o1', outletName: 'JKT', netSalesA: 270000, netSalesB: 210000, transactionsA: 2, transactionsB: 2 },
    { outletId: 'o2', outletName: 'MKS', netSalesA: 50000, netSalesB: 0, transactionsA: 1, transactionsB: 0 },
  ],
  products: [
    { productId: 'p1', productName: 'Parfum A', quantityA: 5, quantityB: 2, revenueA: 250000, revenueB: 120000 },
    { productId: 'p2', productName: 'Parfum B', quantityA: 1, quantityB: 0, revenueA: 50000, revenueB: 0 },
    { productId: 'p3', productName: 'Parfum C', quantityA: 0, quantityB: 2, revenueA: 0, revenueB: 60000 },
  ],
}
const empty: PeriodCompareReport = {
  a: { dateFrom: '2027-01-01', dateTo: '2027-01-02', netSales: 0, transactions: 0, itemsSold: 0 },
  b: { dateFrom: '2026-12-30', dateTo: '2026-12-31', netSales: 0, transactions: 0, itemsSold: 0 },
  outlets: [],
  products: [],
}

describe('Periode A presets', () => {
  const t = '2026-12-03'
  it('computes ranges', () => {
    expect(compareRangeA('hari-ini', t)).toEqual({ from: '2026-12-03', to: '2026-12-03' })
    expect(compareRangeA('kemarin', t)).toEqual({ from: '2026-12-02', to: '2026-12-02' })
    expect(compareRangeA('7-hari', t)).toEqual({ from: '2026-11-27', to: '2026-12-03' })
    expect(compareRangeA('bulan-ini', t)).toEqual({ from: '2026-12-01', to: '2026-12-03' })
    expect(compareRangeA('bulan-lalu', t)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })
  it('recognises presets, default winning ties', () => {
    expect(comparePresetOf('2026-12-01', '2026-12-03', t)).toBe('bulan-ini')
    expect(comparePresetOf('2026-12-02', '2026-12-03', t)).toBe('pilih')
    expect(comparePresetOf('2026-12-03', '2026-12-03', t)).toBe('hari-ini')
    expect(comparePresetOf('2026-12-01', '2026-12-01', '2026-12-01')).toBe('bulan-ini')
    expect(comparePresetOf('2026-12-01', '2026-12-07', '2026-12-07')).toBe('bulan-ini')
  })
  it('has copy and order', () => {
    expect(COMPARE_A_ORDER.map((p) => COMPARE_A_LABEL[p])).toEqual([
      'Hari ini',
      'Kemarin',
      '7 hari terakhir',
      'Bulan ini s.d. hari ini',
      'Bulan lalu',
      'Pilih sendiri',
    ])
    expect(COMPARE_B_ORDER.map((p) => COMPARE_B_LABEL[p])).toEqual([
      'Hari yang sama bulan lalu',
      'Periode sebelumnya',
      'Tahun lalu',
      'Pilih sendiri',
    ])
  })
})

describe('Periode B', () => {
  const r = (f: string, t: string) => ({ from: f, to: t })
  it('bulan-lalu shifts with clamping', () => {
    expect(compareRangeB('bulan-lalu', r('2026-12-01', '2026-12-02'))).toEqual(r('2026-11-01', '2026-11-02'))
    expect(compareRangeB('bulan-lalu', r('2026-03-01', '2026-03-31'))).toEqual(r('2026-02-01', '2026-02-28'))
    expect(compareRangeB('bulan-lalu', r('2026-03-29', '2026-03-31'))).toEqual(r('2026-02-28', '2026-02-28'))
    expect(compareRangeB('bulan-lalu', r('2026-11-01', '2026-11-30'))).toEqual(r('2026-10-01', '2026-10-31'))
    expect(compareRangeB('bulan-lalu', r('2026-01-15', '2026-01-20'))).toEqual(r('2025-12-15', '2025-12-20'))
  })
  it('bulan-lalu month-end mapping only for whole-month periods', () => {
    expect(compareRangeB('bulan-lalu', r('2026-02-28', '2026-02-28'))).toEqual(r('2026-01-28', '2026-01-28'))
    expect(compareRangeB('bulan-lalu', r('2026-11-30', '2026-11-30'))).toEqual(r('2026-10-30', '2026-10-30'))
    expect(compareRangeB('bulan-lalu', r('2026-02-22', '2026-02-28'))).toEqual(r('2026-01-22', '2026-01-28'))
    expect(compareRangeB('bulan-lalu', r('2026-11-24', '2026-11-30'))).toEqual(r('2026-10-24', '2026-10-30'))
    expect(compareRangeB('bulan-lalu', r('2026-10-01', '2026-11-30'))).toEqual(r('2026-09-01', '2026-10-31'))
  })
  it('tahun-lalu', () => {
    expect(compareRangeB('tahun-lalu', r('2028-02-29', '2028-03-01'))).toEqual(r('2027-02-28', '2027-03-01'))
    expect(compareRangeB('tahun-lalu', r('2026-12-01', '2026-12-02'))).toEqual(r('2025-12-01', '2025-12-02'))
    expect(compareRangeB('tahun-lalu', r('2029-02-01', '2029-02-28'))).toEqual(r('2028-02-01', '2028-02-29'))
  })
  it('sebelumnya', () => {
    expect(compareRangeB('sebelumnya', r('2026-12-01', '2026-12-02'))).toEqual(r('2026-11-29', '2026-11-30'))
    expect(compareRangeB('sebelumnya', r('2026-11-01', '2026-11-30'))).toEqual(r('2026-10-02', '2026-10-31'))
  })
  it('shiftMonthsClamped', () => {
    expect(shiftMonthsClamped('2026-03-31', -1)).toBe('2026-02-28')
    expect(shiftMonthsClamped('2026-01-31', 1)).toBe('2026-02-28')
  })
})

describe('change', () => {
  it('follows the Selisih / % / baru rule', () => {
    expect(change(110, 100)).toEqual({ diff: 10, pct: 0.1, isNew: false })
    expect(change(0, 0)).toEqual({ diff: 0, pct: null, isNew: false })
    expect(change(5, 0)).toEqual({ diff: 5, pct: null, isNew: true })
    expect(change(-20, -40)).toEqual({ diff: 20, pct: 0.5, isNew: false })
    expect(change(50, -50)).toEqual({ diff: 100, pct: 2, isNew: false })
  })
})

describe('periodNotes', () => {
  it('reports lengths and overlap', () => {
    expect(periodDays({ from: '2026-12-01', to: '2026-12-02' })).toBe(2)
    expect(periodNotes({ from: '2026-12-01', to: '2026-12-02' }, { from: '2026-11-01', to: '2026-11-02' })).toEqual([])
    expect(periodNotes({ from: '2026-12-01', to: '2026-12-02' }, { from: '2026-11-01', to: '2026-11-07' })).toEqual([
      'Periode A 2 hari, Periode B 7 hari.',
    ])
    expect(periodNotes({ from: '2026-12-01', to: '2026-12-05' }, { from: '2026-12-03', to: '2026-12-07' })).toContain(
      'Periode A dan B tumpang tindih.',
    )
  })
})

describe('report views', () => {
  it('kpis', () => {
    const k = kpis(report)
    expect(k.map((x) => x.key)).toEqual(['netSales', 'transactions', 'avgBasket', 'itemsSold'])
    expect(k.map((x) => x.label)).toEqual(['Penjualan bersih', 'Transaksi', 'Rata-rata keranjang', 'Item terjual'])
    expect(k[0]).toMatchObject({ a: 320000, b: 210000 })
    expect(k[0].change).toEqual({ diff: 110000, pct: 110000 / 210000, isNew: false })
    expect(k[2].a).toBeCloseTo(320000 / 3)
    expect(k[2].b).toBe(105000)
  })
  it('productRows sort and search', () => {
    expect(productRows(report, '', 'naik').map((p) => p.productId)).toEqual(['p1', 'p2', 'p3'])
    expect(productRows(report, '', 'turun').map((p) => p.productId)).toEqual(['p3', 'p2', 'p1'])
    expect(productRows(report, '', 'penjualan-a').map((p) => p.productId)).toEqual(['p1', 'p2', 'p3'])
    expect(productRows(report, 'parfum b', 'naik').map((p) => p.productId)).toEqual(['p2'])
    expect(productRows(report, '', 'naik')[0]).toMatchObject({ diff: 130000, isNew: false })
    expect(productRows(report, '', 'naik')[1]).toMatchObject({ isNew: true, pct: null })
  })
  it('breaks equal Penjualan A ties by Penjualan B desc, then name (as the server does)', () => {
    const prod = (productId: string, productName: string, revenueB: number) => ({
      productId, productName, quantityA: 1, quantityB: 1, revenueA: 100000, revenueB,
    })
    const tied = { ...report, products: [prod('t1', 'Zeta', 10), prod('t2', 'Alfa', 10), prod('t3', 'Beta', 50)] }
    expect(productRows(tied, '', 'penjualan-a').map((p) => p.productId)).toEqual(['t3', 't2', 't1'])
  })
  it('breaks equal outlet Penjualan A ties by Penjualan B desc, then name', () => {
    const out = (outletId: string, outletName: string, netSalesB: number) => ({
      outletId, outletName, netSalesA: 100000, netSalesB, transactionsA: 1, transactionsB: 1,
    })
    const tied = { ...report, outlets: [out('x1', 'Zeta', 10), out('x2', 'Alfa', 10), out('x3', 'Beta', 50)] }
    expect(outletRows(tied).map((o) => o.outletId)).toEqual(['x3', 'x2', 'x1'])
  })
  it('outletRows', () => {
    const rows = outletRows(report)
    expect(rows.find((o) => o.outletId === 'o2')).toMatchObject({ basketA: 50000, basketB: null, pct: null, isNew: true, diff: 50000 })
    expect(rows.find((o) => o.outletId === 'o1')).toMatchObject({ basketA: 135000, basketB: 105000 })
  })
  it('empty report has no NaN', () => {
    const k = kpis(empty)
    expect(k[2]).toMatchObject({ a: null, b: null, change: null })
    for (const x of k) if (x.key !== 'avgBasket') expect(x.change).toEqual({ diff: 0, pct: null, isNew: false })
    expect(productRows(empty, '', 'naik')).toEqual([])
    expect(outletRows(empty)).toEqual([])
    expect(JSON.stringify(k)).not.toMatch(/NaN|Infinity/)
  })
})

describe('exports', () => {
  it('product export header order and % perubahan', () => {
    const rows = toCompareProductExport(productRows(report, '', 'penjualan-a'))
    expect(Object.keys(rows[0])).toEqual(['Produk', 'Qty A', 'Qty B', 'Penjualan A', 'Penjualan B', 'Selisih', '% perubahan'])
    expect(rows[0]['% perubahan']).toBe(108.3)
    expect(rows[1]['% perubahan']).toBe('baru')
    const ten = toCompareProductExport([
      { productId: 'x', productName: 'X', quantityA: 1, quantityB: 1, revenueA: 110, revenueB: 100, ...change(110, 100) },
    ])
    expect(ten[0]['% perubahan']).toBe(10)
    const none = toCompareProductExport([
      { productId: 'y', productName: 'Y', quantityA: 0, quantityB: 0, revenueA: 0, revenueB: 0, ...change(0, 0) },
    ])
    expect(none[0]['% perubahan']).toBe('')
  })
  it('outlet export header order', () => {
    const rows = toCompareOutletExport(outletRows(report))
    expect(Object.keys(rows[0])).toEqual([
      'Outlet',
      'Penjualan A',
      'Penjualan B',
      'Selisih',
      '% perubahan',
      'Transaksi A',
      'Transaksi B',
      'Keranjang A',
      'Keranjang B',
    ])
    expect(rows[1].Outlet).toBe('MKS')
    expect(rows[1]['Keranjang B']).toBe('')
  })
  it('filter summary', () => {
    const a = { from: '2026-12-01', to: '2026-12-03' }
    const b = { from: '2026-11-01', to: '2026-11-03' }
    expect(compareFilterSummary(a, b, null)).toEqual([
      'Semua Outlet',
      'Periode A: 2026-12-01 sampai 2026-12-03',
      'Periode B: 2026-11-01 sampai 2026-11-03',
    ])
    expect(compareFilterSummary(a, b, 'JKT')[0]).toBe('JKT')
    expect(compareFilterSummary(a, b, null, '   ')).toHaveLength(3)
    expect(compareFilterSummary(a, b, 'JKT', ' oud ')).toEqual([
      'JKT',
      'Periode A: 2026-12-01 sampai 2026-12-03',
      'Periode B: 2026-11-01 sampai 2026-11-03',
      'Cari produk: oud',
    ])
  })
})

describe('hubDayFallbacks compare', () => {
  it('defaults to month to date', () => {
    expect(hubDayFallbacks('compare', '', '', '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-03' })
    expect(hubDayFallbacks('compare', '2026-12-02', '', '2026-12-03')).toEqual({ from: '2026-12-03', to: '2026-12-03' })
  })
})

describe('resolveRangeB', () => {
  const a = { from: '2026-12-01', to: '2026-12-03' }
  const bulanLalu = { from: '2026-11-01', to: '2026-11-03' }
  it('treats an empty or unknown mode as bulan-lalu and ignores the B dates', () => {
    expect(resolveRangeB('', '', '', a)).toEqual({ range: bulanLalu, error: null })
    expect(resolveRangeB('ngawur', '2020-01-01', '2020-01-02', a)).toEqual({ range: bulanLalu, error: null })
    expect(resolveRangeB('sebelumnya', '2020-01-01', '2020-01-02', a).range).toEqual(compareRangeB('sebelumnya', a))
  })
  it('pilih uses the given dates', () => {
    expect(resolveRangeB('pilih', '2026-10-01', '2026-10-05', a)).toEqual({
      range: { from: '2026-10-01', to: '2026-10-05' },
      error: null,
    })
  })
  it('pilih with a missing date gives the prefixed message', () => {
    const r = resolveRangeB('pilih', '', '', a)
    expect(r.range).toEqual({ from: '', to: '' })
    expect(r.error).toBe('Periode B: Pilih tanggal Dari dan Sampai.')
  })
  it('pilih with a date that is not a YYYY-MM-DD day gives the pick-dates message', () => {
    const msg = 'Periode B: Pilih tanggal Dari dan Sampai.'
    expect(resolveRangeB('pilih', '2026-1-5', '2026-10-05', a).error).toBe(msg)
    expect(resolveRangeB('pilih', 'foo', '2026-10-05', a).error).toBe(msg)
    expect(resolveRangeB('pilih', '2026-10-01', 'foo', a).error).toBe(msg)
    expect(resolveRangeB('pilih', '2026-13-45', '2026-10-05', a).error).toBe(msg)
  })
  it('pilih with from after to gives the prefixed range message', () => {
    expect(resolveRangeB('pilih', '2026-10-05', '2026-10-01', a).error).toBe(
      `Periode B: ${dateRangeError('2026-10-05', '2026-10-01')}`,
    )
  })
  it('pilih over 366 days gives the prefixed max message', () => {
    expect(resolveRangeB('pilih', '2025-01-01', '2026-01-02', a).error).toBe('Periode B: Rentang maksimal 366 hari.')
  })
  it('a mode-derived B can exceed 366 days', () => {
    const fits = { from: '2024-03-31', to: '2025-03-30' } // 365 days; B = 2024-02-29..2025-02-28 = 366 days
    expect(resolveRangeB('bulan-lalu', '', '', fits).error).toBeNull()
    const over = { from: '2024-03-01', to: '2025-03-01' } // 366 days; B = 2024-02-01..2025-02-01 = 367 days
    expect(resolveRangeB('bulan-lalu', '', '', over).error).toBe('Periode B: Rentang maksimal 366 hari.')
  })
})

describe('productFooterText', () => {
  it('counts everything when it all fits', () => {
    expect(productFooterText(54, 54, '')).toBe('54 produk')
    expect(productFooterText(1, 1, '  ')).toBe('1 produk')
  })
  it('says how many of the total the collapsed table shows', () => {
    expect(productFooterText(54, 50, '')).toBe('Menampilkan 50 dari 54 produk')
    expect(productFooterText(1250, 50, '')).toBe('Menampilkan 50 dari 1.250 produk')
  })
  it('counts results for the search term while searching', () => {
    expect(productFooterText(4, 4, 'Holy Sweet')).toBe('4 hasil untuk “Holy Sweet”')
    expect(productFooterText(80, 50, ' oud ')).toBe('Menampilkan 50 dari 80 hasil untuk “oud”')
  })
  it('has no footer without rows', () => {
    expect(productFooterText(0, 0, 'zzz')).toBeNull()
  })
})

describe('compact date labels', () => {
  it('identifies the year on both sides of a year boundary', () => {
    const label = comparisonDates('2025-12-29', '2026-01-04')
    expect(label).toContain('2025')
    expect(label).toContain('2026')
    expect(comparisonDates('2026-12-01', '2026-12-01')).toBe('1 Des 2026')
  })
  it('keeps the summary readable during edits and for invalid links', () => {
    expect(comparisonDates('2026-12-01', '')).toBe('Lengkapi tanggal')
    expect(comparisonDates('2026-02-29', '2026-03-01')).toBe('Lengkapi tanggal')
    expect(comparisonDates('2026-12-02', '2026-12-01')).toBe('Periksa tanggal')
  })
})
