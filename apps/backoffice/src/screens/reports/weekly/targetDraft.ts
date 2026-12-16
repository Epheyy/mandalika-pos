// Atur target: the editable draft of one month's daily bottle targets, and everything that decides what may be saved.
// Pure; the screen only renders it and talks to the API.
import type { BottleTarget, BottleTargetRow, BottleTargetSave } from '@mandalika/api'
import { DAY_GROUPS, fullWeekTarget, monthDates, monthTarget, plannedTarget, type BottlePlan, type DayGroup } from './weeklyAchievement'
import { GROUP_SHORT } from './weeklyView'

export const MAX_TARGET = 100_000

export interface DraftRow {
  outletId: string
  outletName: string
  onPos: boolean
  /** The version read; the server refuses the whole save when someone else saved since. */
  version: number
  /** What is typed in the four daily fields ('' = empty). */
  values: Record<DayGroup, string>
  overrides: Record<string, number>
}

const PLAIN = /^\d+$/
const GROUPED = /^\d{1,3}(\.\d{3})+$/

/** "1250" and "1.250" are 1250; decimals, signs, text and anything above 100.000 are refused (null). */
export function parseTarget(text: string): number | null {
  const t = text.trim()
  if (!PLAIN.test(t) && !GROUPED.test(t)) return null
  const n = Number(t.replace(/\./g, ''))
  return n <= MAX_TARGET ? n : null
}

const emptyValues = (): Record<DayGroup, string> => ({ monThu: '', friday: '', saturday: '', sunday: '' })

export function toDraft(rows: readonly BottleTargetRow[]): DraftRow[] {
  return rows.map((r) => ({
    outletId: r.outletId,
    outletName: r.outletName,
    onPos: r.onPos,
    version: r.version,
    values: r.target
      ? { monThu: String(r.target.monThu), friday: String(r.target.friday), saturday: String(r.target.saturday), sunday: String(r.target.sunday) }
      : emptyValues(),
    overrides: { ...(r.target?.overrides ?? {}) },
  }))
}

const isEmpty = (v: Record<DayGroup, string>): boolean => DAY_GROUPS.every((g) => v[g].trim() === '')

/** The plan a row would save, or null while a field is empty or invalid. */
function planOf(row: Pick<DraftRow, 'values' | 'overrides'>): BottlePlan | null {
  const nums = DAY_GROUPS.map((g) => parseTarget(row.values[g]))
  if (nums.some((n) => n === null)) return null
  return { monThu: nums[0]!, friday: nums[1]!, saturday: nums[2]!, sunday: nums[3]!, overrides: { ...row.overrides } }
}

const validTarget = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MAX_TARGET

/** Why a row cannot be saved, or null. All four empty with no exceptions is fine: the outlet stays "belum diatur". */
export function rowError(row: DraftRow, month: string): string | null {
  const empties = DAY_GROUPS.filter((g) => row.values[g].trim() === '').length
  const entries = Object.entries(row.overrides)
  if (empties === 4 && entries.length === 0) return null
  if (empties > 0) return 'Isi keempat target harian.'
  const bad = DAY_GROUPS.find((g) => parseTarget(row.values[g]) === null)
  if (bad) return `Target ${GROUP_SHORT[bad]} harus bilangan bulat 0 sampai 100.000.`
  const dates = new Set(monthDates(month))
  for (const [date, value] of entries) {
    if (!dates.has(date)) return `Tanggal ${date} di luar bulan ini.`
    if (!validTarget(value)) return `Target tanggal ${date} harus bilangan bulat 0 sampai 100.000.`
  }
  return null
}

/** Sepekan penuh and Sebulan of the draft; null while the row has no complete plan. */
export function rowTotals(row: DraftRow, month: string): { week: number; month: number } | null {
  const plan = planOf(row)
  return plan ? { week: fullWeekTarget(plan), month: monthTarget(plan, month) } : null
}

/** The target of a day without its exception, for the hint in the exceptions dialog. */
export function baseTarget(row: DraftRow, date: string): number | null {
  const plan = planOf(row)
  return plan ? plannedTarget({ ...plan, overrides: {} }, date) : null
}

const overridesKey = (o: Record<string, number>): string =>
  Object.keys(o).sort().map((d) => `${d}=${o[d]}`).join(',')

/** Same meaning, same text: numbers compare as numbers ("1.250" = "1250"), anything not yet a valid plan by its raw text. */
function signature(values: Record<DayGroup, string>, overrides: Record<string, number>): string {
  const ov = overridesKey(overrides)
  if (isEmpty(values)) return `none|${ov}`
  const plan = planOf({ values, overrides })
  return plan ? `plan|${DAY_GROUPS.map((g) => plan[g]).join(',')}|${ov}` : `raw|${DAY_GROUPS.map((g) => values[g].trim()).join(',')}|${ov}`
}

const savedSignature = (r: BottleTargetRow | undefined): string => {
  const [d] = r ? toDraft([r]) : []
  return d ? signature(d.values, d.overrides) : 'none|'
}

/** Rows whose draft differs from what is saved (including half-typed ones). */
export function changedRows(saved: readonly BottleTargetRow[], draft: readonly DraftRow[]): DraftRow[] {
  const byId = new Map(saved.map((r) => [r.outletId, r]))
  return draft.filter((d) => signature(d.values, d.overrides) !== savedSignature(byId.get(d.outletId)))
}

const isCleared = (d: DraftRow): boolean => isEmpty(d.values) && Object.keys(d.overrides).length === 0

/** Rows that had a target and are being emptied; saving deletes their plan. */
export function clearedRows(saved: readonly BottleTargetRow[], draft: readonly DraftRow[]): DraftRow[] {
  const hadTarget = new Set(saved.filter((r) => r.target).map((r) => r.outletId))
  return changedRows(saved, draft).filter((d) => isCleared(d) && hadTarget.has(d.outletId))
}

/** What to send: only changed rows that are saveable. An emptied row goes without `target`; a half-filled one is left out. */
export function dirtyItems(saved: readonly BottleTargetRow[], draft: readonly DraftRow[]): BottleTargetSave['items'] {
  return changedRows(saved, draft).flatMap((d) => {
    const plan = planOf(d)
    if (plan) return [{ outletId: d.outletId, version: d.version, target: plan as BottleTarget }]
    return isCleared(d) ? [{ outletId: d.outletId, version: d.version }] : []
  })
}

/** Copy last month's four numbers into rows that are still empty; exceptions are never copied, other rows never touched. */
export function fillFromPrevious(draft: readonly DraftRow[], previous: readonly BottleTargetRow[]): { draft: DraftRow[]; filled: number } {
  const plans = new Map(previous.filter((r) => r.target).map((r) => [r.outletId, r.target!]))
  let filled = 0
  const next = draft.map((d) => {
    const p = plans.get(d.outletId)
    if (!p || !isEmpty(d.values)) return d
    filled += 1
    return { ...d, values: { monThu: String(p.monThu), friday: String(p.friday), saturday: String(p.saturday), sunday: String(p.sunday) } }
  })
  return { draft: next, filled }
}

const update = (draft: readonly DraftRow[], outletId: string, fn: (r: DraftRow) => DraftRow): DraftRow[] =>
  draft.map((r) => (r.outletId === outletId ? fn(r) : r))

export const withValue = (draft: readonly DraftRow[], outletId: string, group: DayGroup, text: string): DraftRow[] =>
  update(draft, outletId, (r) => ({ ...r, values: { ...r.values, [group]: text } }))

export const withOverrides = (draft: readonly DraftRow[], outletId: string, overrides: Record<string, number>): DraftRow[] =>
  update(draft, outletId, (r) => ({ ...r, overrides: { ...overrides } }))

const dateFormat = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })
/** "Jum, 25 Desember". */
export const overrideDateLabel = (date: string): string => dateFormat.format(new Date(`${date}T00:00:00Z`))

const stamp = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
/** "Terakhir diubah oleh Dewi, 12 Des 2026 14.05": the most recent save among the rows; null when none was ever saved. */
export function lastEditText(rows: readonly BottleTargetRow[]): string | null {
  const last = rows
    .filter((r) => r.updatedAt)
    .reduce<BottleTargetRow | null>((a, b) => (a === null || (b.updatedAt as string) > (a.updatedAt as string) ? b : a), null)
  if (!last?.updatedAt) return null
  const when = stamp.format(new Date(last.updatedAt))
  return last.updatedByName ? `Terakhir diubah oleh ${last.updatedByName}, ${when}` : `Terakhir diubah ${when}`
}
