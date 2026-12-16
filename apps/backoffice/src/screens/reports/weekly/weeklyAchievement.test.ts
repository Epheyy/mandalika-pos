import { describe, expect, it } from 'vitest'
import {
  buildMatrix,
  calendarWeeks,
  DAY_GROUPS,
  dayGroup,
  fullWeekTarget,
  monthDates,
  monthTarget,
  plannedTarget,
  previousMonth,
  type BottlePlan,
  type WeeklyOutlet,
} from './weeklyAchievement'

const P: BottlePlan = { monThu: 12, friday: 15, saturday: 20, sunday: 18, overrides: {} }
const M = '2026-10'

function outlet(over: Partial<WeeklyOutlet> = {}): WeeklyOutlet {
  return {
    outletId: 'a',
    outletName: 'Outlet A',
    startDate: '2026-01-01',
    today: '2026-10-15',
    todayClosed: false,
    target: P,
    bottles: {},
    ...over,
  }
}

function run(o: WeeklyOutlet[], extra: Partial<Parameters<typeof buildMatrix>[0]> = {}) {
  return buildMatrix({ month: M, outlets: o, week: 'all', group: 'all', basis: 'toDate', columns: 'week', ...extra })
}

describe('calendar', () => {
  it('lists the dates of a month', () => {
    expect(monthDates(M)).toHaveLength(31)
    expect(monthDates('2024-02')).toHaveLength(29)
    expect(() => monthDates('2026-13')).toThrow()
  })
  it('splits a month into Monday-Sunday weeks clipped to the month', () => {
    const w = calendarWeeks(M)
    expect(w).toHaveLength(5)
    expect(w[0].dates).toEqual(['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'])
    expect(w[4].dates[0]).toBe('2026-10-26')
    expect(w[4].dates.at(-1)).toBe('2026-10-31')
    expect(w[1].from).toBe('2026-10-05')
  })
  it('maps dates to day groups and previous month', () => {
    expect(dayGroup('2026-10-01')).toBe('monThu')
    expect(dayGroup('2026-10-02')).toBe('friday')
    expect(dayGroup('2026-10-03')).toBe('saturday')
    expect(dayGroup('2026-10-04')).toBe('sunday')
    expect(previousMonth('2026-01')).toBe('2025-12')
    expect(previousMonth(M)).toBe('2026-09')
  })
})

describe('targets', () => {
  it('sums the plan over real dates', () => {
    expect(monthTarget(P, M)).toBe(451)
    expect(fullWeekTarget(P)).toBe(12 * 4 + 15 + 20 + 18)
    const w = calendarWeeks(M)
    const sum = (dates: string[]) => dates.reduce((s, d) => s + plannedTarget(P, d), 0)
    expect(sum(w[1].dates)).toBe(101)
    expect(sum(w[0].dates)).toBe(65)
  })
  it('lets an exact date replace that date only', () => {
    const plan = { ...P, overrides: { '2026-10-06': 0, '2026-10-09': 30 } }
    expect(monthTarget(plan, M)).toBe(454)
    expect(plannedTarget(plan, '2026-10-13')).toBe(12)
  })
})

describe('buildMatrix', () => {
  it('to-date counts days before today, plus today once closed', () => {
    const open = run([outlet()])
    expect(open.rows[0].total).toMatchObject({ target: 202, countedDays: 14 })
    const closed = run([outlet({ todayClosed: true })])
    expect(closed.rows[0].total).toMatchObject({ target: 214, countedDays: 15 })
    const wk = (m: ReturnType<typeof run>) => m.rows[0].cells
    expect(wk(open)[2].target).toBe(36)
    expect(wk(closed)[2].target).toBe(48)
    expect(wk(open)[3]).toMatchObject({ target: 0, pct: null, countedDays: 0 })
    expect(run([outlet()], { group: 'monThu' }).rows[0].total.target).toBe(96)
    expect(run([outlet({ todayClosed: true })], { group: 'monThu' }).rows[0].total.target).toBe(108)
  })

  it('full basis uses the whole period but only counted actuals', () => {
    const bottles = { '2026-10-14': 5, '2026-10-15': 9 }
    const open = run([outlet({ bottles })], { basis: 'full' })
    expect(open.rows[0].total).toMatchObject({ target: 451, actual: 5 })
    const closed = run([outlet({ bottles, todayClosed: true })], { basis: 'full' })
    expect(closed.rows[0].total).toMatchObject({ target: 451, actual: 14 })
    expect(open.fullTarget).toBe(451)
  })

  it('uses ratio of sums in the footer', () => {
    const a = outlet({ todayClosed: true, bottles: { '2026-10-12': 6, '2026-10-15': 6 } })
    const b = outlet({ outletId: 'b', outletName: 'B', target: { ...P, monThu: 1 } })
    const m = run([a, b], { week: '2026-10-12' })
    expect(m.columns).toHaveLength(1)
    expect(m.rows[0].total.target).toBe(48)
    expect(m.rows[1].total.target).toBe(3)
    expect(m.footer[0]).toMatchObject({ target: 51, actual: 12 })
    expect(m.total.pct).toBeCloseTo(12 / 51)
  })

  it('handles zero plans and missing plans', () => {
    const zero = run([outlet({ target: { ...P, monThu: 0, friday: 0, saturday: 0, sunday: 0 } })])
    expect(zero.rows[0].total).toMatchObject({ target: 0, pct: null })
    const none = run([outlet({ target: undefined }), outlet({ outletId: 'b', outletName: 'B' })])
    expect(none.rows[0].total.target).toBeNull()
    expect(none.footer[0].target).toBeNull()
    expect(none.total).toMatchObject({ target: null, pct: null, unset: 1 })
    expect(none.fullTarget).toBeNull()
  })

  it('honours the start date', () => {
    const m = run([outlet({ startDate: '2026-10-09' })])
    expect(m.rows[0].startedOn).toBe('2026-10-09')
    expect(m.rows[0].cells[0]).toMatchObject({ countedDays: 0, target: 0 })
    const expected = monthDates(M)
      .filter((d) => d >= '2026-10-09')
      .reduce((s, d) => s + plannedTarget(P, d), 0)
    expect(m.fullTarget).toBe(expected)
    expect(run([outlet({ startDate: '2026-10-01' })]).rows[0].startedOn).toBeUndefined()
    expect(run([outlet({ startDate: '2025-06-01' })]).rows[0].startedOn).toBeUndefined()
    const out = run([outlet({ startDate: undefined }), outlet({ outletId: 'c', outletName: 'C', startDate: '2026-11-02' })])
    expect(out.rows).toHaveLength(0)
    expect(out.notOnPos.map((x) => x.outletId)).toEqual(['a', 'c'])
    expect(out.footer.every((c) => c.target === 0)).toBe(true)
  })

  it('group columns match the filtered total', () => {
    const o = outlet({ todayClosed: true, bottles: { '2026-10-06': 4, '2026-10-09': 7 } })
    const m = run([o], { columns: 'group' })
    expect(m.columns).toHaveLength(4)
    expect(m.columns.every((c) => !c.isCurrent)).toBe(true)
    const sum = m.rows[0].cells.reduce((s, c) => s + (c.target ?? 0), 0)
    expect(sum).toBe(m.rows[0].total.target)
    expect(m.rows[0].cells.reduce((s, c) => s + c.actual, 0)).toBe(11)
    const w = run([o], { columns: 'group', week: '2026-10-05' })
    expect(w.columns.flatMap((c) => c.dates).every((d) => d >= '2026-10-05' && d <= '2026-10-11')).toBe(true)
    expect(w.rows[0].total.target).toBe(101)
  })

  it('first day of the month, nothing closed yet', () => {
    const m = run([outlet({ today: '2026-10-01', bottles: { '2026-10-01': 3 } })])
    for (const c of [...m.rows[0].cells, m.rows[0].total, ...m.footer, m.total]) {
      expect(c.pct).toBeNull()
      expect(Number.isFinite(c.actual)).toBe(true)
      expect(Number.isFinite(c.target ?? 0)).toBe(true)
    }
    expect(m.running).toEqual({ bottles: 3, outlets: 1 })
  })

  it("uses each outlet's own today", () => {
    const m = run([outlet(), outlet({ outletId: 'b', outletName: 'B', today: '2026-10-16' })])
    expect(m.rows[0].total.countedDays).toBe(14)
    expect(m.rows[1].total.countedDays).toBe(15)
  })

  it('reports running, closed today and the current week', () => {
    const m = run([
      outlet({ bottles: { '2026-10-15': 8 } }),
      outlet({ outletId: 'b', outletName: 'B', todayClosed: true, bottles: { '2026-10-15': 5 } }),
    ])
    expect(m.running).toEqual({ bottles: 8, outlets: 1 })
    expect(m.closedToday).toBe(1)
    expect(m.columns.map((c) => c.isCurrent)).toEqual([false, false, true, false, false])
    expect(run([outlet()], { group: 'friday' }).running.outlets).toBe(0)
  })

  it('allows negative days', () => {
    const m = run([outlet({ bottles: { '2026-10-05': 5, '2026-10-06': -7 } })])
    expect(m.rows[0].total.actual).toBe(-2)
    expect(m.rows[0].total.pct!).toBeLessThan(0)
    expect(Number.isFinite(m.rows[0].total.pct!)).toBe(true)
  })

  it('treats past months as complete and future months as not started', () => {
    const past = buildMatrix({ month: '2026-09', outlets: [outlet({ today: '2026-10-15' })], week: 'all', group: 'all', basis: 'toDate', columns: 'week' })
    const pastFull = buildMatrix({ month: '2026-09', outlets: [outlet({ today: '2026-10-15' })], week: 'all', group: 'all', basis: 'full', columns: 'week' })
    expect(past.rows[0].total.target).toBe(pastFull.rows[0].total.target)
    expect(past.rows[0].total.countedDays).toBe(30)
    const future = buildMatrix({ month: '2026-12', outlets: [outlet()], week: 'all', group: 'all', basis: 'toDate', columns: 'week' })
    expect(future.rows[0].total.countedDays).toBe(0)
  })

  it('treats an unknown week as all and does not mutate input', () => {
    const o = outlet()
    const snap = JSON.stringify(o)
    expect(run([o], { week: 'nonsense' }).columns).toHaveLength(5)
    expect(JSON.stringify(o)).toBe(snap)
  })
})

describe('buildMatrix review fixes', () => {
  it('a day-group filter in group mode returns only that column with its original index', () => {
    const o = outlet({ todayClosed: true })
    const m = run([o], { columns: 'group', group: 'friday' })
    expect(m.columns).toHaveLength(1)
    expect(m.columns[0]).toMatchObject({ key: 'friday', index: 1 })
    expect(m.rows[0].cells[0]).toEqual(m.rows[0].total)
  })

  it('each group column equals the row total of the same run filtered to that group', () => {
    const o = outlet({ todayClosed: true, bottles: { '2026-10-06': 4, '2026-10-09': 7, '2026-10-10': 2 } })
    const m = run([o], { columns: 'group' })
    DAY_GROUPS.forEach((g, i) => {
      const filtered = run([o], { group: g })
      expect(m.rows[0].cells[i]).toEqual(filtered.rows[0].total)
      expect(m.footer[i]).toEqual(filtered.total)
    })
  })

  it.each(['toDate', 'full'] as const)('first day of the month, nothing closed yet (%s)', (basis) => {
    const m = run([outlet({ today: '2026-10-01', bottles: { '2026-10-01': 3 } })], { basis })
    for (const c of [...m.rows[0].cells, m.rows[0].total, ...m.footer, m.total]) {
      expect(c.pct).toBeNull()
      expect(c.countedDays).toBe(0)
      expect(c.actual).toBe(0)
    }
  })

  it('a row with no plan but a later start has no unset in a column before the start', () => {
    const m = run([outlet({ target: undefined, startDate: '2026-10-09' })])
    expect(m.rows[0].cells[0]).toMatchObject({ unset: 0 })
    expect(m.footer[0]).toMatchObject({ unset: 0, target: 0 })
    expect(m.footer[1].unset).toBe(1)
    expect(m.footer[1].target).toBeNull()
  })

  it('footer actual includes bottles of a row without a plan', () => {
    const m = run([
      outlet({ bottles: { '2026-10-05': 4 } }),
      outlet({ outletId: 'b', outletName: 'B', target: undefined, bottles: { '2026-10-05': 6 } }),
    ])
    expect(m.footer[1].actual).toBe(10)
    expect(m.total.actual).toBe(10)
    expect(m.footer[1].target).toBeNull()
  })

  it('a week filter keeps the original column index', () => {
    const m = run([outlet()], { week: '2026-10-05' })
    expect(m.columns).toHaveLength(1)
    expect(m.columns[0]).toMatchObject({ key: '2026-10-05', index: 1 })
  })

  it('an outlet that started on the last day of the month is in rows', () => {
    const m = run([outlet({ startDate: '2026-10-31' })])
    expect(m.rows).toHaveLength(1)
    expect(m.notOnPos).toHaveLength(0)
    expect(m.rows[0].startedOn).toBe('2026-10-31')
    expect(m.fullTarget).toBe(plannedTarget(P, '2026-10-31'))
  })

  it('bottles dated before the start date count nowhere', () => {
    const m = run([outlet({ startDate: '2026-10-09', today: '2026-10-10', bottles: { '2026-10-05': 9, '2026-10-09': 2 } })])
    expect(m.rows[0].total.actual).toBe(2)
    const early = run([outlet({ startDate: '2026-10-09', today: '2026-10-05', bottles: { '2026-10-05': 9 } })])
    expect(early.running).toEqual({ bottles: 0, outlets: 0 })
  })

  it('isCurrent is true when only the second outlet today falls in the week', () => {
    const m = run([outlet({ today: '2026-10-15' }), outlet({ outletId: 'b', outletName: 'B', today: '2026-10-27' })])
    expect(m.columns.map((c) => c.isCurrent)).toEqual([false, false, true, false, true])
  })

  it('calendar results do not depend on the process timezone', () => {
    // Deleting TZ does not restore the zone on Windows: put the original zone back by name.
    const before = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    process.env.TZ = 'America/Los_Angeles'
    try {
      expect(new Date(2026, 9, 1).getTimezoneOffset()).toBe(420)
      expect(monthDates(M)).toHaveLength(31)
      expect(dayGroup('2026-10-04')).toBe('sunday')
      expect(calendarWeeks(M)[1].start).toBe('2026-10-05')
      expect(monthTarget(P, M)).toBe(451)
    } finally {
      process.env.TZ = before
    }
  })
})
