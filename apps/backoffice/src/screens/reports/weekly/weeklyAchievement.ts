// Pencapaian Mingguan pure calculation: per-outlet daily bottle counts and targets in, week / day-group matrix out.
// Dates are UTC YYYY-MM-DD strings. No clock: each outlet carries its own "today" from the server.

export type DayGroup = 'monThu' | 'friday' | 'saturday' | 'sunday'
export const DAY_GROUPS: readonly DayGroup[] = ['monThu', 'friday', 'saturday', 'sunday']

export interface BottlePlan {
  monThu: number
  friday: number
  saturday: number
  sunday: number
  overrides: Record<string, number>
}

export interface WeeklyOutlet {
  outletId: string
  outletName: string
  startDate?: string
  today: string
  todayClosed: boolean
  target?: BottlePlan
  bottles: Record<string, number>
}

export type Basis = 'toDate' | 'full'
export type ColumnMode = 'week' | 'group'

export interface Week {
  start: string
  dates: string[]
  from: string
  to: string
}

export interface Cell {
  target: number | null
  actual: number
  pct: number | null
  countedDays: number
  unset: number
}

interface MatrixColumn {
  key: string
  kind: ColumnMode
  index: number
  dates: string[]
  isCurrent: boolean
}

interface MatrixRow {
  outletId: string
  outletName: string
  startedOn?: string
  cells: Cell[]
  total: Cell
}

export interface Matrix {
  columns: MatrixColumn[]
  rows: MatrixRow[]
  footer: Cell[]
  total: Cell
  fullTarget: number | null
  running: { bottles: number; outlets: number }
  closedToday: number
  notOnPos: { outletId: string; outletName: string }[]
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const DAY_MS = 86_400_000

function toMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function monthDates(month: string): string[] {
  const match = MONTH_RE.exec(month)
  if (!match) throw new Error(`Invalid month: ${month}`)
  const year = Number(match[1])
  const mon = Number(match[2])
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

export function dayGroup(date: string): DayGroup {
  const dow = new Date(toMs(date)).getUTCDay()
  if (dow === 5) return 'friday'
  if (dow === 6) return 'saturday'
  if (dow === 0) return 'sunday'
  return 'monThu'
}

export function calendarWeeks(month: string): Week[] {
  const weeks: Week[] = []
  for (const date of monthDates(month)) {
    const dow = new Date(toMs(date)).getUTCDay()
    const start = fromMs(toMs(date) - ((dow + 6) % 7) * DAY_MS)
    const last = weeks[weeks.length - 1]
    if (last && last.start === start) {
      weeks[weeks.length - 1] = { ...last, dates: [...last.dates, date], to: date }
    } else {
      weeks.push({ start, dates: [date], from: date, to: date })
    }
  }
  return weeks
}

export function plannedTarget(plan: BottlePlan, date: string): number {
  if (Object.prototype.hasOwnProperty.call(plan.overrides, date)) return plan.overrides[date]
  return plan[dayGroup(date)]
}

export function monthTarget(plan: BottlePlan, month: string): number {
  return monthDates(month).reduce((sum, d) => sum + plannedTarget(plan, d), 0)
}

export function fullWeekTarget(plan: BottlePlan): number {
  return plan.monThu * 4 + plan.friday + plan.saturday + plan.sunday
}

export function previousMonth(month: string): string {
  const match = MONTH_RE.exec(month)
  if (!match) throw new Error(`Invalid month: ${month}`)
  const year = Number(match[1])
  const mon = Number(match[2])
  return mon === 1 ? `${year - 1}-12` : `${match[1]}-${String(mon - 1).padStart(2, '0')}`
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

function pctOf(target: number | null, actual: number, countedDays: number): number | null {
  if (target === null || target <= 0 || countedDays <= 0) return null
  return actual / target
}

function isCounted(o: WeeklyOutlet, date: string): boolean {
  return date < o.today || (date === o.today && o.todayClosed)
}

function aggregate(o: WeeklyOutlet, dates: string[], basis: Basis): Cell {
  const inScope = dates.filter((d) => !o.startDate || d >= o.startDate)
  const counted = inScope.filter((d) => isCounted(o, d))
  const actual = sum(counted.map((d) => o.bottles[d] ?? 0))
  const targetDays = basis === 'full' ? inScope : counted
  const target = o.target ? sum(targetDays.map((d) => plannedTarget(o.target!, d))) : null
  return {
    target,
    actual,
    pct: pctOf(target, actual, counted.length),
    countedDays: counted.length,
    unset: !o.target && inScope.length > 0 ? 1 : 0,
  }
}

function combine(cells: Cell[]): Cell {
  const unset = sum(cells.map((c) => c.unset))
  const actual = sum(cells.map((c) => c.actual))
  const countedDays = sum(cells.map((c) => c.countedDays))
  const target = unset > 0 ? null : sum(cells.map((c) => c.target ?? 0))
  return { target, actual, pct: pctOf(target, actual, countedDays), countedDays, unset }
}

interface MatrixInput {
  month: string
  outlets: WeeklyOutlet[]
  week: string | 'all'
  group: DayGroup | 'all'
  basis: Basis
  columns: ColumnMode
}

export function buildMatrix(input: MatrixInput): Matrix {
  const { month, outlets, basis } = input
  const all = monthDates(month)
  const monthEnd = all[all.length - 1]
  const weeks = calendarWeeks(month)
  const picked = weeks.find((w) => w.start === input.week)
  const inGroup = (d: string) => input.group === 'all' || dayGroup(d) === input.group

  const rowOutlets = outlets.filter((o) => o.startDate !== undefined && o.startDate <= monthEnd)
  const notOnPos = outlets
    .filter((o) => o.startDate === undefined || o.startDate > monthEnd)
    .map((o) => ({ outletId: o.outletId, outletName: o.outletName }))

  const selection = (picked ? picked.dates : all).filter(inGroup)

  const columns: MatrixColumn[] = []
  if (input.columns === 'week') {
    weeks.forEach((w, index) => {
      if (picked && picked.start !== w.start) return
      const isCurrent = rowOutlets.some((o) => o.today >= w.from && o.today <= w.to)
      columns.push({ key: w.start, kind: 'week', index, dates: w.dates.filter(inGroup), isCurrent })
    })
  } else {
    DAY_GROUPS.forEach((g, index) => {
      if (input.group !== 'all' && input.group !== g) return
      columns.push({ key: g, kind: 'group', index, dates: selection.filter((d) => dayGroup(d) === g), isCurrent: false })
    })
  }
  const allDates = columns.flatMap((c) => c.dates)
  const selected = new Set(allDates)

  const rows: MatrixRow[] = rowOutlets.map((o) => {
    const row: MatrixRow = {
      outletId: o.outletId,
      outletName: o.outletName,
      cells: columns.map((c) => aggregate(o, c.dates, basis)),
      total: aggregate(o, allDates, basis),
    }
    const started = o.startDate!
    return started > all[0] && started <= monthEnd ? { ...row, startedOn: started } : row
  })

  const footer = columns.map((_, i) => combine(rows.map((r) => r.cells[i])))
  const total = combine(rows.map((r) => r.total))

  const fullCells = rowOutlets.map((o) => aggregate(o, allDates, 'full'))
  const fullUnset = sum(fullCells.map((c) => c.unset))
  const fullTarget = fullUnset > 0 ? null : sum(fullCells.map((c) => c.target ?? 0))

  let runningBottles = 0
  let runningOutlets = 0
  let closedToday = 0
  for (const o of rowOutlets) {
    if (!selected.has(o.today) || o.today < o.startDate!) continue
    if (o.todayClosed) {
      closedToday += 1
    } else {
      runningBottles += o.bottles[o.today] ?? 0
      runningOutlets += 1
    }
  }

  return {
    columns,
    rows,
    footer,
    total,
    fullTarget,
    running: { bottles: runningBottles, outlets: runningOutlets },
    closedToday,
    notOnPos,
  }
}
