// Pencapaian Mingguan view logic: URL values, labels, summary tiles, cell text and export rows. Pure; the
// numbers come from weeklyAchievement.ts, nothing here re-derives them.
import type { ListSchema } from '../../../lib/router/useListState'
import type { OutletCoverage } from '../../../lib/outletCoverage'
import type { StatTile } from '../../../ui/StatTiles'
import {
  DAY_GROUPS,
  calendarWeeks,
  monthDates,
  type Basis,
  type Cell,
  type ColumnMode,
  type DayGroup,
  type Matrix,
  type Week,
  type WeeklyOutlet,
} from './weeklyAchievement'

export type WeeklyScreen = 'target' | 'ukuran'

interface WeeklyState {
  bulan: string
  minggu: string
  hari: string
  target: string
  kolom: string
  layar: string
  [key: string]: string
}

// '' = the current month, resolved when read (a module constant would go stale past midnight).
export const WEEKLY_SCHEMA: ListSchema<WeeklyState> = {
  bulan: { key: 'bulan', default: '' },
  minggu: { key: 'minggu', default: 'all' },
  hari: { key: 'hari', default: 'all' },
  target: { key: 'target', default: 'toDate' },
  kolom: { key: 'kolom', default: 'week' },
  layar: { key: 'layar', default: '' },
}

const DASH = '—'
const UNSET = 'belum diatur'
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export const GROUP_SHORT: Record<DayGroup, string> = { monThu: 'S-K', friday: 'J', saturday: 'S', sunday: 'M' }
export const GROUP_LONG: Record<DayGroup, string> = { monThu: 'Senin–Kamis', friday: 'Jumat', saturday: 'Sabtu', sunday: 'Hari Minggu' }
export const BASIS_LABEL: Record<Basis, string> = { toDate: 'S.d. hari ini', full: 'Penuh' }
export const COLUMN_LABEL: Record<ColumnMode, string> = { week: 'Per minggu', group: 'Per kelompok hari' }

const integer = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const formatBottles = (n: number): string => integer.format(n)
export const formatPct = (ratio: number): string => `${oneDecimal.format(ratio * 100)}%`

// URL values: anything invalid falls back to the default.
export const monthOf = (raw: string, current: string): string => (MONTH_RE.test(raw) ? raw : current)
export const weekOf = (raw: string, month: string): string => (calendarWeeks(month).some((w) => w.start === raw) ? raw : 'all')
export const groupOf = (raw: string): DayGroup | 'all' => (DAY_GROUPS.includes(raw as DayGroup) ? (raw as DayGroup) : 'all')
export const basisOf = (raw: string): Basis => (raw === 'full' ? 'full' : 'toDate')
export const columnsOf = (raw: string): ColumnMode => (raw === 'group' ? 'group' : 'week')
export const screenOf = (raw: string): WeeklyScreen | null => (raw === 'target' || raw === 'ukuran' ? raw : null)

const monthName = (month: string): string => MONTHS[Number(month.slice(5)) - 1]
export const monthLabel = (month: string): string => `${monthName(month)} ${month.slice(0, 4)}`
const shortDate = (date: string): string => `${Number(date.slice(8))} ${MONTHS_SHORT[Number(date.slice(5, 7)) - 1]}`
const shortRange = (from: string, to: string): string =>
  from === to ? shortDate(from) : `${Number(from.slice(8))}–${Number(to.slice(8))} ${MONTHS_SHORT[Number(to.slice(5, 7)) - 1]}`

export const weekRangeLabel = (w: Week): string => shortRange(w.from, w.to)
const weekTitle = (index: number): string => `Minggu ${index + 1}`

type Option = { value: string; label: string }

/** 24 months back to next month; a month picked from the URL outside that range is kept so the select never lies. */
export function monthOptions(current: string, selected: string): Option[] {
  const at = Number(current.slice(0, 4)) * 12 + Number(current.slice(5)) - 1
  const months = Array.from({ length: 26 }, (_, i) => at + 1 - i).map((n) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`)
  const all = months.includes(selected) ? months : [...months, selected].sort().reverse()
  return all.map((m) => ({ value: m, label: monthLabel(m) }))
}

export function weekOptions(month: string): Option[] {
  const weeks = calendarWeeks(month).map((w, i) => ({ value: w.start, label: `${weekTitle(i)} (${weekRangeLabel(w)})` }))
  return [{ value: 'all', label: 'Semua minggu' }, ...weeks]
}

export const groupOptions: readonly Option[] = [
  { value: 'all', label: 'Semua hari' },
  ...DAY_GROUPS.map((g) => ({ value: g, label: `${GROUP_SHORT[g]} (${GROUP_LONG[g]})` })),
]

export interface ColumnHead {
  key: string
  title: string
  sub: string
  isCurrent: boolean
}

export function columnHeads(matrix: Matrix, month: string): ColumnHead[] {
  const weeks = calendarWeeks(month)
  return matrix.columns.map((c) => {
    if (c.kind === 'week') return { key: c.key, title: weekTitle(c.index), sub: weekRangeLabel(weeks[c.index]), isCurrent: c.isCurrent }
    const g = DAY_GROUPS[c.index]
    return { key: c.key, title: GROUP_SHORT[g], sub: GROUP_LONG[g], isCurrent: false }
  })
}

/** "1–31 Des": the days the Total column covers under the current filters. */
export function totalSub(matrix: Matrix): string {
  const dates = matrix.columns.flatMap((c) => c.dates).sort()
  return dates.length === 0 ? '' : shortRange(dates[0], dates[dates.length - 1])
}

/** "Desember 2026 · botol · data s.d. 16 Desember 2026"; no data date without rows or for a future month. */
export function headerMeta(month: string, matrix: Matrix, outlets: readonly WeeklyOutlet[], thisMonth: string): string {
  const base = `${monthLabel(month)} · botol`
  const ids = new Set(matrix.rows.map((r) => r.outletId))
  const todays = outlets.filter((o) => ids.has(o.outletId)).map((o) => o.today)
  if (todays.length === 0 || month > thisMonth) return base
  const monthEnd = monthDates(month).at(-1)!
  const latest = todays.reduce((a, b) => (a > b ? a : b))
  const day = latest > monthEnd ? monthEnd : latest
  return `${base} · data s.d. ${Number(day.slice(8))} ${monthLabel(month)}`
}

/** The "Cakupan" line: a covered manager sees all their outlets whatever the header says. */
export function scopeLine(s: { activeName: string | null; coverageCount: number | null }): string {
  if (s.coverageCount !== null) return `Cakupan: Semua outlet Anda (${s.coverageCount})`
  return `Cakupan: ${s.activeName ?? 'Semua outlet'} · mengikuti pilihan di header`
}

/** A manager covering two or more (not all) outlets sees them all here, whatever the header says; their count, else null. */
export function coverageCountOf(role: string | undefined, cov: OutletCoverage): number | null {
  return role === 'manager' && !cov.allOutlets && cov.outletIds.length >= 2 ? cov.outletIds.length : null
}

interface Selection {
  month: string
  week: string
  group: DayGroup | 'all'
}

function selectionNote(sel: Selection): string {
  const weeks = calendarWeeks(sel.month)
  const w = weeks.findIndex((x) => x.start === sel.week)
  const when = w < 0 ? `Semua tanggal, 1–${monthDates(sel.month).length} ${monthName(sel.month)}` : `${weekTitle(w)}, ${weekRangeLabel(weeks[w])}`
  return sel.group === 'all' ? when : `${when} · ${GROUP_SHORT[sel.group]}`
}

const bottles = (n: number | null): string => (n === null ? DASH : `${formatBottles(n)} botol`)

export function tiles(matrix: Matrix, basis: Basis, sel: Selection): StatTile[] {
  const { total, running } = matrix
  const whole = sel.week === 'all' && sel.group === 'all'
  const pct: StatTile = {
    label: 'Pencapaian',
    value: total.pct === null ? DASH : formatPct(total.pct),
    note: total.unset > 0 ? `${total.unset} outlet belum diatur` : `Aktual ÷ target ${basis === 'full' ? 'penuh' : 's.d. hari ini'}`,
  }
  const actual: StatTile = {
    label: 'Aktual',
    value: bottles(total.actual),
    note: running.outlets > 0 ? `Hari ini berjalan: ${formatBottles(running.bottles)} botol di ${running.outlets} outlet, belum dihitung` : undefined,
  }
  const target: StatTile = {
    label: basis === 'full' ? 'Target penuh' : 'Target s.d. hari ini',
    value: bottles(total.target),
    note: basis === 'full' ? undefined : `${matrix.closedToday} dari ${matrix.rows.length} outlet sudah tutup hari ini`,
  }
  const full: StatTile = {
    label: whole ? 'Target sebulan' : 'Target penuh pilihan',
    value: bottles(matrix.fullTarget),
    note: selectionNote(sel),
  }
  return [pct, actual, target, full]
}

export interface CellView {
  target: string
  actual: string
  pct: string
  reached: boolean
}

/** What a Target / Aktual / % cell prints. "belum diatur" only when the cell counts an outlet without a target. */
export function cellText(cell: Cell, basis: Basis): CellView {
  const counted = cell.countedDays > 0
  let target = DASH
  if (cell.unset > 0) target = UNSET
  else if (cell.target !== null && (counted || basis === 'full')) target = formatBottles(cell.target)
  return {
    target,
    actual: counted ? formatBottles(cell.actual) : DASH,
    pct: cell.pct === null ? DASH : formatPct(cell.pct),
    reached: cell.pct !== null && cell.pct >= 1,
  }
}

function exportCells(cell: Cell, basis: Basis): [string | number, string | number, string] {
  const t = cellText(cell, basis)
  const target = t.target === DASH || t.target === UNSET ? t.target : (cell.target ?? t.target)
  return [target, t.actual === DASH ? DASH : cell.actual, t.pct]
}

/** One record per outlet plus the total row, the columns in the order shown. */
export function exportRows(matrix: Matrix, heads: readonly ColumnHead[], basis: Basis): Record<string, unknown>[] {
  const titles = [...heads.map((h) => h.title), 'Total']
  const record = (name: string, cells: readonly Cell[]): Record<string, unknown> => {
    const out: Record<string, unknown> = { Outlet: name }
    cells.forEach((c, i) => {
      const [target, actual, pct] = exportCells(c, basis)
      out[`${titles[i]} Target`] = target
      out[`${titles[i]} Aktual`] = actual
      out[`${titles[i]} %`] = pct
    })
    return out
  }
  const rows = matrix.rows.map((r) => record(r.startedOn ? `${r.outletName} (mulai ${shortDate(r.startedOn)})` : r.outletName, [...r.cells, r.total]))
  return [...rows, record(`Total ${matrix.rows.length} outlet`, [...matrix.footer, matrix.total])]
}

export function exportFilterSummary(f: { month: string; week: string; group: DayGroup | 'all'; basis: Basis; columns: ColumnMode; scope: string }): string[] {
  const weeks = calendarWeeks(f.month)
  const w = weeks.findIndex((x) => x.start === f.week)
  return [
    monthLabel(f.month),
    w < 0 ? 'Semua minggu' : `${weekTitle(w)} (${weekRangeLabel(weeks[w])})`,
    f.group === 'all' ? 'Semua hari' : `${GROUP_SHORT[f.group]} (${GROUP_LONG[f.group]})`,
    BASIS_LABEL[f.basis],
    COLUMN_LABEL[f.columns],
    f.scope,
  ]
}
