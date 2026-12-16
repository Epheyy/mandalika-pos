// Pencapaian Mingguan view logic: URL values, labels, summary tiles, cell text and export rows. Pure; the
// numbers come from weeklyAchievement.ts, nothing here re-derives them.
import type { ListSchema } from '../../../lib/router/useListState'
import { buildExportName } from '../../../lib/csvUtils'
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

/** What the page reads from the URL, already validated. */
export interface WeeklyViewState {
  month: string
  week: string
  group: DayGroup | 'all'
  basis: Basis
  columns: ColumnMode
}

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
// The server refuses months outside these years.
const MIN_YEAR = 2020
const MAX_YEAR = 2100
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export const GROUP_SHORT: Record<DayGroup, string> = { monThu: 'S-K', friday: 'J', saturday: 'S', sunday: 'M' }
export const GROUP_LONG: Record<DayGroup, string> = { monThu: 'Senin–Kamis', friday: 'Jumat', saturday: 'Sabtu', sunday: 'Hari Minggu' }
export const BASIS_LABEL: Record<Basis, string> = { toDate: 'S.d. hari ini', full: 'Penuh' }
export const COLUMN_LABEL: Record<ColumnMode, string> = { week: 'Per minggu', group: 'Per kelompok hari' }

const integer = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const formatBottles = (n: number): string => integer.format(n)
/** The ratio as a percentage with one decimal; a ratio below 1 never rounds up to 100.0 (a target missed by a bottle is not reached). */
function pctValue(ratio: number): number {
  const rounded = Math.round(ratio * 1000) / 10
  return ratio < 1 && rounded >= 100 ? 99.9 : rounded
}
const formatPct = (ratio: number): string => `${oneDecimal.format(pctValue(ratio))}%`

// URL values: anything invalid falls back to the default.
export const monthOf = (raw: string, current: string): string => {
  const m = MONTH_RE.exec(raw)
  return m && Number(m[1]) >= MIN_YEAR && Number(m[1]) <= MAX_YEAR ? raw : current
}
export const weekOf = (raw: string, month: string): string => (calendarWeeks(month).some((w) => w.start === raw) ? raw : 'all')
export const groupOf = (raw: string): DayGroup | 'all' => (DAY_GROUPS.includes(raw as DayGroup) ? (raw as DayGroup) : 'all')
export const basisOf = (raw: string): Basis => (raw === 'full' ? 'full' : 'toDate')
export const columnsOf = (raw: string): ColumnMode => (raw === 'group' ? 'group' : 'week')
export const screenOf = (raw: string): WeeklyScreen | null => (raw === 'target' || raw === 'ukuran' ? raw : null)

const monthName = (month: string): string => MONTHS[Number(month.slice(5)) - 1]
export const monthLabel = (month: string): string => `${monthName(month)} ${month.slice(0, 4)}`
export const shortDate = (date: string): string => `${Number(date.slice(8))} ${MONTHS_SHORT[Number(date.slice(5, 7)) - 1]}`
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
  const [monthStart, monthEnd] = [`${month}-01`, monthDates(month).at(-1)!]
  const latest = todays.reduce((a, b) => (a > b ? a : b))
  if (latest < monthStart) return base
  const day = latest > monthEnd ? monthEnd : latest
  return `${base} · data s.d. ${Number(day.slice(8))} ${monthLabel(month)}`
}

/** The "Cakupan" line: a covered manager sees all their outlets whatever the header says. */
export function scopeLine(s: { activeOutletId: string | null; activeName: string | null; coverageCount: number | null }): string {
  if (s.coverageCount !== null) return `Cakupan: Semua outlet Anda (${s.coverageCount})`
  const name = s.activeOutletId ? (s.activeName ?? 'Outlet terpilih') : 'Semua outlet'
  return `Cakupan: ${name} · mengikuti pilihan di header`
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
  const counted = total.countedDays > 0
  const pct: StatTile = {
    label: 'Pencapaian',
    value: total.pct === null ? DASH : formatPct(total.pct),
    note: total.unset > 0 ? `${total.unset} outlet belum diatur` : `Aktual ÷ target ${basis === 'full' ? 'penuh' : 's.d. hari ini'}`,
  }
  const actual: StatTile = {
    label: 'Aktual',
    value: counted ? bottles(total.actual) : DASH,
    note: running.outlets > 0 ? `Hari ini berjalan: ${formatBottles(running.bottles)} botol di ${running.outlets} outlet, belum dihitung` : undefined,
  }
  const reporting = matrix.closedToday + running.outlets
  const toDate: StatTile = {
    label: 'Target s.d. hari ini',
    value: counted ? bottles(total.target) : DASH,
    note: reporting > 0 ? `${matrix.closedToday} dari ${reporting} outlet sudah tutup hari ini` : undefined,
  }
  const full: StatTile = {
    label: whole ? 'Target sebulan' : 'Target penuh pilihan',
    value: bottles(matrix.fullTarget),
    note: selectionNote(sel),
  }
  // "Penuh" has no tile of its own: the full target of the selection is the last tile.
  return basis === 'full' ? [pct, actual, full] : [pct, actual, toDate, full]
}

interface CellView {
  target: string
  actual: string
  pct: string
  reached: boolean
}

/** What a Target / Aktual / % cell prints. An outlet without a target is a dash here; the table says so once under its name. */
export function cellText(cell: Cell, basis: Basis): CellView {
  const counted = cell.countedDays > 0
  let target = DASH
  if (cell.unset === 0 && cell.target !== null && (counted || basis === 'full')) target = formatBottles(cell.target)
  return {
    target,
    actual: counted ? formatBottles(cell.actual) : DASH,
    pct: cell.pct === null ? DASH : formatPct(cell.pct),
    reached: cell.pct !== null && cell.pct >= 1,
  }
}

function exportCells(cell: Cell, basis: Basis): [string | number, string | number, string | number] {
  const t = cellText(cell, basis)
  const target = cell.unset > 0 ? UNSET : t.target === DASH ? DASH : (cell.target ?? DASH)
  return [target, t.actual === DASH ? DASH : cell.actual, cell.pct === null ? DASH : pctValue(cell.pct)]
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
  const unset = matrix.total.unset
  const totalName = `Total ${matrix.rows.length} outlet${unset > 0 ? ` (${unset} outlet belum diatur)` : ''}`
  return [...rows, record(totalName, [...matrix.footer, matrix.total])]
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

/** "Semua outlet Anda (3)" for a covered manager, else the active outlet's name ("Outlet terpilih" while it is not loaded), else "Semua outlet". */
export function exportScope(activeOutletId: string | null, outletName: string | null, coverageCount: number | null): string {
  if (coverageCount !== null) return `Semua outlet Anda (${coverageCount})`
  return activeOutletId ? (outletName ?? 'Outlet terpilih') : 'Semua outlet'
}

const GROUP_FILE: Record<DayGroup, string> = { monThu: 'senin-kamis', friday: 'jumat', saturday: 'sabtu', sunday: 'hari-minggu' }

/** File name base: the outlet (not for a covered manager, who always gets all theirs), month, week and day group when filtered, basis. */
export function exportFileName(f: Omit<WeeklyViewState, 'columns'>, outletName: string | null, coverageCount: number | null): string {
  const w = calendarWeeks(f.month).findIndex((x) => x.start === f.week)
  return buildExportName('pencapaian-mingguan', [
    coverageCount !== null ? null : outletName,
    f.month,
    w < 0 ? null : `minggu-${w + 1}`,
    f.group === 'all' ? null : GROUP_FILE[f.group],
    BASIS_LABEL[f.basis],
  ])
}

/** The URL keys one filter change writes. A new month starts on the whole month, and the current month stays out of the URL. */
export function urlPatch(patch: Partial<WeeklyViewState>, thisMonth: string): Record<string, string> {
  return {
    ...(patch.month !== undefined && { bulan: patch.month === thisMonth ? '' : patch.month, minggu: 'all' }),
    ...(patch.week !== undefined && { minggu: patch.week }),
    ...(patch.group !== undefined && { hari: patch.group }),
    ...(patch.basis !== undefined && { target: patch.basis }),
    ...(patch.columns !== undefined && { kolom: patch.columns }),
  }
}

/** The sub-screen the URL asks for; only someone who can edit ever gets one. */
export const screenFor = (canEdit: boolean, raw: string): WeeklyScreen | null => (canEdit ? screenOf(raw) : null)
