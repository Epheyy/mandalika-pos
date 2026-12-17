// Bandingkan Periode pure helpers: Periode A presets, Periode B derivation, change figures, table rows, export rows.
// Days are Jakarta YYYY-MM-DD strings. Money follows the server's net-sales rule; nothing here re-derives it.
import type { PeriodCompareReport } from '@mandalika/api'
import { countLabel, formatCount } from '../../lib/countLabel'
import { shiftDay } from '../../lib/businessDay'
import { peakRangeError } from './peakHours'
import { dateRangeError, isDay } from './reportFilters'

export type DayRange = { from: string; to: string }
export type ComparePresetA = 'hari-ini' | 'kemarin' | '7-hari' | 'bulan-ini' | 'bulan-lalu' | 'pilih'
export type CompareModeB = 'bulan-lalu' | 'sebelumnya' | 'tahun-lalu' | 'pilih'
export type CompareSort = 'penjualan-a' | 'naik' | 'turun'
export type CompareChange = { diff: number; pct: number | null; isNew: boolean }

export type CompareProductRow = PeriodCompareReport['products'][number] & CompareChange
export type CompareOutletRow = PeriodCompareReport['outlets'][number] &
  CompareChange & { basketA: number | null; basketB: number | null }

export const COMPARE_A_LABEL: Record<ComparePresetA, string> = {
  'hari-ini': 'Hari ini',
  kemarin: 'Kemarin',
  '7-hari': '7 hari terakhir',
  'bulan-ini': 'Bulan ini s.d. hari ini',
  'bulan-lalu': 'Bulan lalu',
  pilih: 'Pilih sendiri',
}
export const COMPARE_A_ORDER: ComparePresetA[] = ['hari-ini', 'kemarin', '7-hari', 'bulan-ini', 'bulan-lalu', 'pilih']

export const COMPARE_B_LABEL: Record<CompareModeB, string> = {
  'bulan-lalu': 'Hari yang sama bulan lalu',
  sebelumnya: 'Periode sebelumnya',
  'tahun-lalu': 'Tahun lalu',
  pilih: 'Pilih sendiri',
}
export const COMPARE_B_ORDER: CompareModeB[] = ['bulan-lalu', 'sebelumnya', 'tahun-lalu', 'pilih']

export function compareRangeA(p: Exclude<ComparePresetA, 'pilih'>, today: string): DayRange {
  switch (p) {
    case 'hari-ini':
      return { from: today, to: today }
    case 'kemarin': {
      const d = shiftDay(today, -1)
      return { from: d, to: d }
    }
    case '7-hari':
      return { from: shiftDay(today, -6), to: today }
    case 'bulan-ini':
      return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'bulan-lalu': {
      const to = shiftDay(`${today.slice(0, 7)}-01`, -1)
      return { from: `${to.slice(0, 7)}-01`, to }
    }
  }
}

// Order matters: the default wins the ties (1st of a month, 7th of a month).
const PRESET_MATCH_ORDER = ['bulan-ini', 'hari-ini', 'kemarin', '7-hari', 'bulan-lalu'] as const

export function comparePresetOf(from: string, to: string, today: string): ComparePresetA {
  for (const p of PRESET_MATCH_ORDER) {
    const r = compareRangeA(p, today)
    if (r.from === from && r.to === to) return p
  }
  return 'pilih'
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate() // m is 1-based

/** Moves a day by whole months (negative = back); a day past the target month's end clamps to its last day. */
export function shiftMonthsClamped(day: string, months: number): string {
  const idx = +day.slice(0, 4) * 12 + (+day.slice(5, 7) - 1) + months
  const y = Math.floor(idx / 12)
  const m = (idx % 12) + 1
  const d = Math.min(+day.slice(8, 10), daysInMonth(y, m))
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const isLastOfMonth = (day: string) => +day.slice(8, 10) === daysInMonth(+day.slice(0, 4), +day.slice(5, 7))

/** The last day of the month that `shiftMonthsClamped(day, months)` lands in. */
function shiftToMonthEnd(day: string, months: number): string {
  const shifted = shiftMonthsClamped(day, months)
  return `${shifted.slice(0, 8)}${String(daysInMonth(+shifted.slice(0, 4), +shifted.slice(5, 7))).padStart(2, '0')}`
}

const dayNumber = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export function comparisonDates(from: string, to: string): string {
  if (!isDay(from) || !isDay(to)) return 'Lengkapi tanggal'
  if (from > to) return 'Periksa tanggal'
  return dateLabel.formatRange(new Date(from), new Date(to))
}

export function periodDays(r: DayRange): number {
  return dayNumber(r.to) - dayNumber(r.from) + 1
}

export function compareRangeB(m: Exclude<CompareModeB, 'pilih'>, a: DayRange): DayRange {
  if (m === 'sebelumnya') {
    const to = shiftDay(a.from, -1)
    return { from: shiftDay(to, -(periodDays(a) - 1)), to }
  }
  const months = m === 'bulan-lalu' ? -1 : -12
  // Both ends shift with plain clamping. Only when A is whole months (from = day 1 of its month AND to = last day of
  // its month) does B's end map to the last day of the target month; otherwise `to` just clamps like `from`.
  const wholeMonths = a.from.slice(8, 10) === '01' && isLastOfMonth(a.to)
  return {
    from: shiftMonthsClamped(a.from, months),
    to: wholeMonths ? shiftToMonthEnd(a.to, months) : shiftMonthsClamped(a.to, months),
  }
}

const isModeB = (v: string): v is Exclude<CompareModeB, 'pilih'> =>
  v === 'bulan-lalu' || v === 'sebelumnya' || v === 'tahun-lalu'

/**
 * The B range the hub shows and validates. An unknown or empty `pb` is the default (bulan-lalu); 'pilih' takes the
 * typed dates as given. The error covers every mode: a valid 366-day A can shift to a 367-day B.
 */
export function resolveRangeB(
  pb: string,
  pbDari: string,
  pbSampai: string,
  a: DayRange,
): { range: DayRange; error: string | null } {
  const range = pb === 'pilih' ? { from: pbDari, to: pbSampai } : compareRangeB(isModeB(pb) ? pb : 'bulan-lalu', a)
  // A typed or URL-carried B date that is not a real day would otherwise do NaN math below (or reach the server).
  if (pb === 'pilih' && !(isDay(range.from) && isDay(range.to))) return { range, error: 'Periode B: Pilih tanggal Dari dan Sampai.' }
  const problem = dateRangeError(range.from, range.to) ?? peakRangeError(range.from, range.to)
  return { range, error: problem === null ? null : `Periode B: ${problem}` }
}

export function periodNotes(a: DayRange, b: DayRange): string[] {
  const notes: string[] = []
  const da = periodDays(a)
  const db = periodDays(b)
  if (da !== db) notes.push(`Periode A ${da} hari, Periode B ${db} hari.`)
  if (a.from <= b.to && b.from <= a.to) notes.push('Periode A dan B tumpang tindih.')
  return notes
}

/** Selisih = A - B; % = diff / |B|; "baru" when B = 0 and A != 0; no % when both are 0. */
export function change(a: number, b: number): CompareChange {
  const diff = a - b
  if (b === 0) return { diff, pct: null, isNew: a !== 0 }
  return { diff, pct: diff / Math.abs(b), isNew: false }
}

const basket = (net: number, tx: number): number | null => (tx > 0 ? net / tx : null)

function withChange<T>(row: T, a: number, b: number): T & CompareChange {
  return { ...row, ...change(a, b) }
}

export function productRows(r: PeriodCompareReport, search: string, sort: CompareSort): CompareProductRow[] {
  const q = search.trim().toLowerCase()
  const rows = r.products
    .filter((p) => q === '' || p.productName.toLowerCase().includes(q))
    .map((p) => withChange(p, p.revenueA, p.revenueB))
  const key = (p: CompareProductRow) => (sort === 'penjualan-a' ? -p.revenueA : sort === 'naik' ? -p.diff : p.diff)
  // Ties follow the server's order: A desc, then B desc, then name.
  const tieB = (x: CompareProductRow, y: CompareProductRow) => (sort === 'penjualan-a' ? y.revenueB - x.revenueB : 0)
  return rows.sort((x, y) => key(x) - key(y) || tieB(x, y) || x.productName.localeCompare(y.productName))
}

/** Rows the collapsed Per produk table prints. */
export const PRODUCT_LIMIT = 50

/**
 * The line under the Per produk table: "54 produk", "Menampilkan 50 dari 54 produk", or while searching
 * "4 hasil untuk “Holy Sweet”". Null when there are no rows (the empty text speaks instead).
 */
export function productFooterText(total: number, shown: number, search: string): string | null {
  if (total === 0) return null
  const q = search.trim()
  const noun = q === '' ? 'produk' : 'hasil'
  const tail = q === '' ? '' : ` untuk “${q}”`
  if (shown < total) return `Menampilkan ${formatCount(shown)} dari ${countLabel(total, noun)}${tail}`
  return `${countLabel(total, noun)}${tail}`
}

export function outletRows(r: PeriodCompareReport): CompareOutletRow[] {
  return r.outlets
    .map((o) => ({
      ...withChange(o, o.netSalesA, o.netSalesB),
      basketA: basket(o.netSalesA, o.transactionsA),
      basketB: basket(o.netSalesB, o.transactionsB),
    }))
    .sort((x, y) => y.netSalesA - x.netSalesA || y.netSalesB - x.netSalesB || x.outletName.localeCompare(y.outletName))
}

export type CompareKpi = {
  key: 'netSales' | 'transactions' | 'avgBasket' | 'itemsSold'
  label: string
  a: number | null
  b: number | null
  change: CompareChange | null
}

export function kpis(r: PeriodCompareReport): CompareKpi[] {
  const tile = (key: CompareKpi['key'], label: string, a: number | null, b: number | null): CompareKpi => ({
    key,
    label,
    a,
    b,
    change: a === null || b === null ? null : change(a, b),
  })
  return [
    tile('netSales', 'Penjualan bersih', r.a.netSales, r.b.netSales),
    tile('transactions', 'Transaksi', r.a.transactions, r.b.transactions),
    tile('avgBasket', 'Rata-rata keranjang', basket(r.a.netSales, r.a.transactions), basket(r.b.netSales, r.b.transactions)),
    tile('itemsSold', 'Item terjual', r.a.itemsSold, r.b.itemsSold),
  ]
}

/** % perubahan cell: a number with one decimal, "baru", or blank. */
function pctCell(c: CompareChange): number | string {
  if (c.isNew) return 'baru'
  return c.pct === null ? '' : Math.round(c.pct * 1000) / 10
}

export function toCompareProductExport(rows: CompareProductRow[]): Record<string, unknown>[] {
  return rows.map((p) => ({
    Produk: p.productName,
    'Qty A': p.quantityA,
    'Qty B': p.quantityB,
    'Penjualan A': p.revenueA,
    'Penjualan B': p.revenueB,
    Selisih: p.diff,
    '% perubahan': pctCell(p),
  }))
}

export function toCompareOutletExport(rows: CompareOutletRow[]): Record<string, unknown>[] {
  return rows.map((o) => ({
    Outlet: o.outletName,
    'Penjualan A': o.netSalesA,
    'Penjualan B': o.netSalesB,
    Selisih: o.diff,
    '% perubahan': pctCell(o),
    'Transaksi A': o.transactionsA,
    'Transaksi B': o.transactionsB,
    'Keranjang A': o.basketA ?? '',
    'Keranjang B': o.basketB ?? '',
  }))
}

export function compareFilterSummary(a: DayRange, b: DayRange, outletName: string | null, search = ''): string[] {
  const summary = [outletName ?? 'Semua Outlet', `Periode A: ${a.from} sampai ${a.to}`, `Periode B: ${b.from} sampai ${b.to}`]
  const q = search.trim()
  return q === '' ? summary : [...summary, `Cari produk: ${q}`]
}
