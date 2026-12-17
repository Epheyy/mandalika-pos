// Jam Ramai (peak hours) pure helpers: presets, heatmap grid, per-day averages, busiest cell, tables, export rows.
// The report holds only non-empty (weekday, hourSlot) cells; weekdayDays says how many Senin..Minggu fall in the
// period. "Per hari" divides a weekday's figures by its own occurrences, aggregates (Per jam rows, column totals,
// grand total) by the period's day count. Money follows the server's net-sales rule; nothing here re-derives it.
import type { PeakHoursReport } from '@mandalika/api'
import { shiftDay } from '../../lib/businessDay'

export type PeakPreset = '7-hari' | '4-minggu' | 'bulan-ini' | 'bulan-lalu' | 'pilih'
export type PeakMeasure = 'transactions' | 'netSales' | 'avgBasket'
export type PeakView = 'perDay' | 'total'

export const WEEKDAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'] as const

export interface PeakGrid {
  slots: number[]
  rows: { weekday: number; label: string; cells: (number | null)[]; total: number | null }[]
  colTotals: (number | null)[]
  max: number
}

export interface PeakTableRow {
  label: string
  transactions: number
  netSales: number
  avgBasket: number | null
  share: number | null
}

export interface PeakBusiest {
  weekday: number
  slot: number
  transactions: number
  netSales: number
}

/** `today` and results are Jakarta YYYY-MM-DD day strings. */
export function peakPresetRange(preset: Exclude<PeakPreset, 'pilih'>, today: string): { from: string; to: string } {
  switch (preset) {
    case '7-hari':
      return { from: shiftDay(today, -6), to: today }
    case '4-minggu':
      return { from: shiftDay(today, -27), to: today }
    case 'bulan-ini':
      return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'bulan-lalu': {
      const thisMonthStart = `${today.slice(0, 7)}-01`
      const to = shiftDay(thisMonthStart, -1)
      return { from: `${to.slice(0, 7)}-01`, to }
    }
  }
}

export function slotLabel(slot: number): string {
  return String(slot).padStart(2, '0')
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)
const divide = (n: number, d: number): number | null => (d > 0 ? n / d : null)

function periodDays(r: PeakHoursReport): number {
  return sum(r.weekdayDays)
}

function weekdayCount(r: PeakHoursReport, weekday: number): number {
  return r.weekdayDays[weekday - 1] ?? 0
}

function slotRange(r: PeakHoursReport): number[] {
  if (r.cells.length === 0) return []
  const slots = r.cells.map((c) => c.hourSlot)
  const lo = Math.min(...slots)
  const hi = Math.max(...slots)
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
}

interface Totals {
  transactions: number
  netSales: number
}

/** A (transactions, netSales) pair expressed for the view; `days` is the divisor for perDay. */
function scaled(t: Totals, view: PeakView, days: number): { transactions: number; netSales: number } | null {
  if (view === 'total') return t
  const tx = divide(t.transactions, days)
  const net = divide(t.netSales, days)
  return tx === null || net === null ? null : { transactions: tx, netSales: net }
}

function measureOf(t: Totals, measure: PeakMeasure, view: PeakView, days: number): number | null {
  if (t.transactions === 0 && t.netSales === 0) return null
  if (measure === 'avgBasket') return divide(t.netSales, t.transactions)
  const s = scaled(t, view, days)
  return s === null ? null : s[measure]
}

const add = (a: Totals, b: Totals): Totals => ({ transactions: a.transactions + b.transactions, netSales: a.netSales + b.netSales })
const ZERO: Totals = { transactions: 0, netSales: 0 }

export function buildPeakGrid(r: PeakHoursReport, measure: PeakMeasure, view: PeakView): PeakGrid {
  const slots = slotRange(r)
  const days = periodDays(r)
  const byKey = new Map<string, Totals>()
  for (const c of r.cells) byKey.set(`${c.weekday}:${c.hourSlot}`, { transactions: c.transactions, netSales: c.netSales })

  const rows = WEEKDAYS.map((label, i) => {
    const weekday = i + 1
    const wdDays = weekdayCount(r, weekday)
    const raw = slots.map((s) => byKey.get(`${weekday}:${s}`) ?? ZERO)
    const cells = raw.map((t) => measureOf(t, measure, view, wdDays))
    return { weekday, label, cells, total: measureOf(raw.reduce(add, ZERO), measure, view, wdDays) }
  })
  const colTotals = slots.map((s) => {
    const col = WEEKDAYS.reduce((acc, _l, i) => add(acc, byKey.get(`${i + 1}:${s}`) ?? ZERO), ZERO)
    return measureOf(col, measure, view, days)
  })
  const max = Math.max(0, ...rows.flatMap((row) => row.cells.filter((c): c is number => c !== null)))
  return { slots, rows, colTotals, max }
}

/** Busiest cell by transactions (in the view's units); ties: higher net, then earlier weekday, then earlier slot. */
export function busiest(r: PeakHoursReport, view: PeakView): PeakBusiest | null {
  let best: PeakBusiest | null = null
  for (const c of r.cells) {
    if (c.transactions <= 0) continue
    const s = scaled(c, view, weekdayCount(r, c.weekday))
    if (s === null) continue
    const cand: PeakBusiest = { weekday: c.weekday, slot: c.hourSlot, transactions: s.transactions, netSales: s.netSales }
    if (best === null || beats(cand, best)) best = cand
  }
  return best
}

function beats(a: PeakBusiest, b: PeakBusiest): boolean {
  if (a.transactions !== b.transactions) return a.transactions > b.transactions
  if (a.netSales !== b.netSales) return a.netSales > b.netSales
  if (a.weekday !== b.weekday) return a.weekday < b.weekday
  return a.slot < b.slot
}

function tableRow(label: string, t: Totals, view: PeakView, days: number, reportNet: number): PeakTableRow {
  const s = scaled(t, view, days) ?? ZERO
  return {
    label,
    transactions: s.transactions,
    netSales: s.netSales,
    avgBasket: divide(t.netSales, t.transactions),
    share: reportNet > 0 ? t.netSales / reportNet : null,
  }
}

/** "Per jam": one row per slot in the continuous range; perDay divides by the period's day count. */
export function perHourRows(r: PeakHoursReport, view: PeakView): PeakTableRow[] {
  const days = periodDays(r)
  return slotRange(r).map((slot) => {
    const t = r.cells.filter((c) => c.hourSlot === slot).reduce<Totals>(add, ZERO)
    return tableRow(slotLabel(slot), t, view, days, r.netSales)
  })
}

/** "Per hari": Senin..Minggu; perDay divides each weekday by its own occurrences. */
export function perDayRows(r: PeakHoursReport, view: PeakView): PeakTableRow[] {
  return WEEKDAYS.map((label, i) => {
    const t = r.cells.filter((c) => c.weekday === i + 1).reduce<Totals>(add, ZERO)
    return tableRow(label, t, view, weekdayCount(r, i + 1), r.netSales)
  })
}

/** One row per non-empty cell, always raw totals plus per-day averages. */
export function toPeakExportRows(r: PeakHoursReport): Record<string, unknown>[] {
  return r.cells.map((c) => {
    const days = weekdayCount(r, c.weekday)
    return {
      Hari: WEEKDAYS[c.weekday - 1],
      Jam: slotLabel(c.hourSlot),
      Transaksi: c.transactions,
      'Penjualan bersih': c.netSales,
      'Rata-rata keranjang': divide(c.netSales, c.transactions) ?? '',
      'Rata-rata transaksi per hari': divide(c.transactions, days) ?? '',
      'Rata-rata penjualan per hari': divide(c.netSales, days) ?? '',
    }
  })
}

/** The whole period as one figure for the view (the heatmap's Total/Total corner), from the server's own totals. */
export function grandTotal(r: PeakHoursReport, measure: PeakMeasure, view: PeakView): number | null {
  return measureOf({ transactions: r.transactions, netSales: r.netSales }, measure, view, periodDays(r))
}

/** Heatmap shade 0 (no sales) or 1..5 from value / max. */
export function shadeStep(value: number | null, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (value === null || value <= 0 || max <= 0) return 0
  return Math.min(5, Math.max(1, Math.ceil((value / max) * 5))) as 1 | 2 | 3 | 4 | 5
}

/** Hub day fallbacks (used when dari/sampai are absent): Jam Ramai opens on the last 4 weeks, others on today. */
export function hubDayFallbacks(tab: string, dari: string, sampai: string, today: string): { from: string; to: string } {
  if (tab === 'peak' && dari === '' && sampai === '') {
    const r = peakPresetRange('4-minggu', today)
    return { from: r.from, to: r.to }
  }
  if (tab === 'compare' && dari === '' && sampai === '') return { from: `${today.slice(0, 7)}-01`, to: today }
  return { from: today, to: today }
}

export const PEAK_PRESET_LABEL: Record<PeakPreset, string> = {
  '7-hari': '7 hari terakhir',
  '4-minggu': '4 minggu terakhir',
  'bulan-ini': 'Bulan ini',
  'bulan-lalu': 'Bulan lalu',
  pilih: 'Pilih sendiri',
}
export const PEAK_PRESET_ORDER: PeakPreset[] = ['7-hari', '4-minggu', 'bulan-ini', 'bulan-lalu', 'pilih']

/**
 * A Dari/Sampai edit on the peak tab. Both sides go into the URL (the edited one plus the one currently shown), so
 * the 4-week default, which only exists while both are absent, cannot collapse to today on the untouched side.
 */
export function peakDateEdit(side: 'dari' | 'sampai', value: string, shownFrom: string, shownTo: string): { from: string; to: string } {
  return side === 'dari' ? { from: value, to: shownTo } : { from: shownFrom, to: value }
}

const oneDecimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })

/** Compact money for a heatmap cell, no "Rp" ("200 rb", "1,2 jt"); the full Rupiah stays in the aria-label. */
export function peakCellMoney(v: number): string {
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1_000_000_000) return `${sign}${oneDecimal.format(abs / 1_000_000_000)} M`
  if (abs >= 1_000_000) return `${sign}${oneDecimal.format(abs / 1_000_000)} jt`
  if (abs >= 1_000) return `${sign}${oneDecimal.format(abs / 1_000)} rb`
  return `${sign}${oneDecimal.format(abs)}`
}

/** Export filter lines: the outlet (null = all) and the dates. */
export function peakFilterSummary(dateFrom: string, dateTo: string, outletName: string | null): string[] {
  return [outletName ?? 'Semua Outlet', `${dateFrom} sampai ${dateTo}`]
}

const PRESETS_SHOWN = ['7-hari', '4-minggu', 'bulan-ini', 'bulan-lalu'] as const

/** The preset whose range equals from..to, else 'pilih'. */
export function peakPresetOf(from: string, to: string, today: string): PeakPreset {
  for (const p of PRESETS_SHOWN) {
    const r = peakPresetRange(p, today)
    if (r.from === from && r.to === to) return p
  }
  return 'pilih'
}

const MAX_PEAK_DAYS = 366
const dayNumber = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000

/** Jam Ramai needs both dates and at most 366 days inclusive (from <= to is the hub's own rangeError). */
export function peakRangeError(from: string, to: string): string | null {
  if (from === '' || to === '') return 'Pilih tanggal Dari dan Sampai.'
  return dayNumber(to) - dayNumber(from) + 1 > MAX_PEAK_DAYS ? 'Rentang maksimal 366 hari.' : null
}

/** Use the local clock in details while retaining the 24–47 business-day slot in the grid and export. */
export function peakClockRange(slot: number): string {
  return slotLabel(slot % 24) + '.00–' + slotLabel((slot + 1) % 24) + '.00'
}
