import { describe, expect, it } from 'vitest'
import {
  backToRingkasanHash,
  canOpenTransactions,
  contextLine,
  paymentShareRows,
  periodUnit,
  transactionsLink,
  trendTicks,
} from './ringkasanView'
import { buildTrend, type PayRow, type TrendPoint } from './metrics'

// A Saturday in local time.
const NOW = new Date(2026, 11, 5, 14, 30)

const points = (labels: string[]): TrendPoint[] => labels.map((label) => ({ label, revenue: 0, orders: 0 }))

describe('contextLine', () => {
  it('reads the day, the unit and the outlet for Hari ini', () => {
    expect(contextLine('today', NOW, null)).toBe('5 Desember 2026 · Per jam · Semua outlet')
  })
  it('spans the week and the month with the year once, and names the outlet', () => {
    expect(contextLine('7d', NOW, 'MANDALIKA AEON BSD')).toBe('29 November – 5 Desember 2026 · Per hari · MANDALIKA AEON BSD')
    expect(contextLine('30d', NOW, 'MANDALIKA AEON BSD')).toBe('6 November – 5 Desember 2026 · Per hari · MANDALIKA AEON BSD')
  })
  it('keeps both years when the window crosses New Year', () => {
    expect(contextLine('7d', new Date(2027, 0, 3), null)).toBe('28 Desember 2026 – 3 Januari 2027 · Per hari · Semua outlet')
  })
  it('says Semua tanggal per month for Semua', () => {
    expect(contextLine('all', NOW, 'Outlet A')).toBe('Semua tanggal · Per bulan · Outlet A')
  })
  it('names the same unit the trend really buckets by', () => {
    expect(buildTrend([], 'today', NOW)).toHaveLength(24)
    expect(periodUnit('today')).toBe('Per jam')
    expect(buildTrend([], '7d', NOW)).toHaveLength(7)
    expect(buildTrend([], '30d', NOW)).toHaveLength(30)
    expect(periodUnit('7d')).toBe('Per hari')
    expect(periodUnit('30d')).toBe('Per hari')
    expect(periodUnit('all')).toBe('Per bulan')
  })
})

describe('trendTicks', () => {
  it('prints 00, 04, 08, 12, 16, 20, 23 for Hari ini, every hour present', () => {
    const trend = buildTrend([], 'today', NOW)
    expect(trendTicks('today', trend)).toEqual(['00', '04', '08', '12', '16', '20', '23'])
  })
  it('prints every day of the week', () => {
    const trend = buildTrend([], '7d', NOW)
    expect(trendTicks('7d', trend)).toEqual(trend.map((p) => p.label))
  })
  it('prints every 5th day plus the last for 30 hari', () => {
    const trend = buildTrend([], '30d', NOW)
    expect(trendTicks('30d', trend)).toEqual(['6/11', '11/11', '16/11', '21/11', '26/11', '1/12', '5/12'])
  })
  it('prints every month up to eight, then thins evenly and keeps the last month', () => {
    expect(trendTicks('all', points(['Des 2026']))).toEqual(['Des 2026'])
    const months = points(Array.from({ length: 20 }, (_, i) => `M${i}`))
    const ticks = trendTicks('all', months)
    expect(ticks.length).toBeLessThanOrEqual(8)
    expect(ticks[ticks.length - 1]).toBe('M19')
  })
})

describe('paymentShareRows', () => {
  const pay: PayRow[] = [
    { method: 'cash', label: 'Tunai', amount: 750 },
    { method: 'qris', label: 'QRIS', amount: 250 },
    { method: 'card', label: 'Kartu', amount: 0 },
  ]
  it('gives each method its share of the total on one scale', () => {
    const rows = paymentShareRows(pay)
    expect(rows.map((r) => r.percent)).toEqual([75, 25, 0])
    expect(rows.map((r) => r.barPercent)).toEqual([75, 25, 0])
  })
  it('shows nothing for a net-negative method and does not divide by zero', () => {
    expect(paymentShareRows([{ method: 'cash', label: 'Tunai', amount: -50 }])[0]).toMatchObject({ percent: 0, barPercent: 0 })
    expect(paymentShareRows([])).toEqual([])
  })
})

describe('transactionsLink', () => {
  it('carries the dashboard window and where it came from', () => {
    expect(transactionsLink('7d', NOW)).toBe('#/laporan/transaksi?dari=2026-11-29&sampai=2026-12-05&asal=ringkasan')
    expect(transactionsLink('30d', NOW)).toBe('#/laporan/transaksi?dari=2026-11-06&sampai=2026-12-05&asal=ringkasan&periode=30h')
    expect(transactionsLink('today', NOW)).toBe('#/laporan/transaksi?dari=2026-12-05&sampai=2026-12-05&asal=ringkasan&periode=hari-ini')
  })
  it('lifts the date bounds for Semua', () => {
    expect(transactionsLink('all', NOW)).toBe('#/laporan/transaksi?semua=1&asal=ringkasan&periode=semua')
  })
})

describe('backToRingkasanHash', () => {
  it('returns to the dashboard with the period it was left on', () => {
    expect(backToRingkasanHash({ asal: 'ringkasan', periode: '30h' })).toBe('#/ringkasan?periode=30h')
    expect(backToRingkasanHash({ asal: 'ringkasan' })).toBe('#/ringkasan')
    expect(backToRingkasanHash({ asal: 'ringkasan', periode: 'bogus' })).toBe('#/ringkasan')
  })
  it('is absent when Transaksi was not opened from Ringkasan', () => {
    expect(backToRingkasanHash({})).toBeNull()
    expect(backToRingkasanHash({ asal: 'lain' })).toBeNull()
  })
})

describe('canOpenTransactions', () => {
  it('needs view_transactions unless admin', () => {
    expect(canOpenTransactions(null)).toBe(false)
    expect(canOpenTransactions({ role: 'admin' })).toBe(true)
    expect(canOpenTransactions({ role: 'manager', permissions: ['view_transactions'] })).toBe(true)
    expect(canOpenTransactions({ role: 'manager', permissions: ['view_dashboard'] })).toBe(false)
  })
})
