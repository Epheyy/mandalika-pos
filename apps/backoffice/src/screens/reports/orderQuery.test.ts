import { expect, it } from 'vitest'
import { lastDaysRange, orderFilterParams } from './orderQuery'

const empty = { dateFrom: '', dateTo: '', status: '', payment: '', q: '' }

it('omits empty filters so the range stays unbounded', () => {
  expect(orderFilterParams(empty)).toEqual({})
})

it('maps filters to server params and trims text', () => {
  expect(orderFilterParams({ dateFrom: '2026-03-01', dateTo: '2026-03-02', status: 'refunded', payment: ' QRIS ', q: ' ani ' }))
    .toEqual({ dateFrom: '2026-03-01', dateTo: '2026-03-02', status: 'refunded', paymentMethod: 'QRIS', q: 'ani' })
})

it('last-30-days is inclusive of today', () => {
  expect(lastDaysRange(30, new Date(2026, 2, 31, 10))).toEqual({ dateFrom: '2026-03-02', dateTo: '2026-03-31' })
})

import { canViewSummary, transaksiFilters, transaksiTotalLabel, transaksiTotalNote } from './orderQuery'

const range = { dateFrom: '2026-03-02', dateTo: '2026-03-31' }

it('view_transactions alone cannot call the summary; view_reports and admin can', () => {
  expect(canViewSummary(false, ['view_transactions'])).toBe(false)
  expect(canViewSummary(false, ['view_reports'])).toBe(true)
  expect(canViewSummary(true, [])).toBe(true)
})

it('keeps the 30-day window without search and drops it for a search or "Semua tanggal"', () => {
  const base = { status: '', payment: '', q: '' }
  expect(transaksiFilters(range, false, base)).toMatchObject(range)
  expect(transaksiFilters(range, false, { ...base, q: 'ani' })).toMatchObject({ dateFrom: '', dateTo: '', q: 'ani' })
  expect(transaksiFilters(range, true, base)).toMatchObject({ dateFrom: '', dateTo: '' })
  expect(transaksiFilters(range, false, { ...base, q: '   ' })).toMatchObject(range)
})

it('leaves the total out instead of showing 0 when it is unloaded or not allowed', () => {
  const fmt = (n: number) => `Rp${n}`
  expect(transaksiTotalLabel(undefined, fmt)).toBeNull()
  expect(transaksiTotalLabel(0, fmt)).toBe('Total Rp0')
  expect(transaksiTotalLabel(16939000, fmt)).toBe('Total Rp16939000')
})

it('explains the per-method total only under a single payment method filter', () => {
  const method = 'Dengan filter metode pembayaran, Total hanya menjumlahkan bagian metode itu, dikurangi refund lewat metode itu.'
  expect(transaksiTotalNote('')).toContain('refund sudah dikurangi')
  expect(transaksiTotalNote('')).not.toContain(method)
  expect(transaksiTotalNote('split')).not.toContain(method)
  expect(transaksiTotalNote('qris')).toContain(method)
  expect(transaksiTotalNote('qris')).toContain('refund sudah dikurangi')
})
