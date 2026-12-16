import { describe, expect, it } from 'vitest'
import { buildMatrix, calendarWeeks, type BottlePlan, type WeeklyOutlet } from './weeklyAchievement'
import {
  WEEKLY_SCHEMA,
  cellText,
  columnHeads,
  coverageCountOf,
  exportFilterSummary,
  exportRows,
  groupOf,
  headerMeta,
  monthLabel,
  monthOf,
  monthOptions,
  scopeLine,
  screenOf,
  tiles,
  totalSub,
  weekOf,
  weekOptions,
  weekRangeLabel,
} from './weeklyView'

const P: BottlePlan = { monThu: 12, friday: 15, saturday: 20, sunday: 18, overrides: {} }
const M = '2026-10'

const outlet = (over: Partial<WeeklyOutlet> = {}): WeeklyOutlet => ({
  outletId: 'a',
  outletName: 'Outlet A',
  startDate: '2026-01-01',
  today: '2026-10-15',
  todayClosed: false,
  target: P,
  bottles: { '2026-10-05': 100, '2026-10-15': 11 },
  ...over,
})
const run = (o: WeeklyOutlet[], extra: Partial<Parameters<typeof buildMatrix>[0]> = {}) =>
  buildMatrix({ month: M, outlets: o, week: 'all', group: 'all', basis: 'toDate', columns: 'week', ...extra })

describe('URL values', () => {
  it('falls back to the default for an invalid value', () => {
    expect(monthOf('2026-13', '2026-12')).toBe('2026-12')
    expect(monthOf('', '2026-12')).toBe('2026-12')
    expect(monthOf('2026-10', '2026-12')).toBe('2026-10')
    expect(weekOf('2026-10-05', M)).toBe('2026-10-05')
    expect(weekOf('2026-10-06', M)).toBe('all')
    expect(groupOf('friday')).toBe('friday')
    expect(groupOf('rabu')).toBe('all')
    expect(screenOf('target')).toBe('target')
    expect(screenOf('ukuran')).toBe('ukuran')
    expect(screenOf('lain')).toBeNull()
    expect(WEEKLY_SCHEMA.target.default).toBe('toDate')
    expect(WEEKLY_SCHEMA.kolom.default).toBe('week')
  })
})

describe('labels', () => {
  it('names months, weeks and ranges in Indonesian', () => {
    expect(monthLabel('2026-12')).toBe('Desember 2026')
    const dec = calendarWeeks('2026-12')
    expect(weekRangeLabel(dec[1])).toBe('7–13 Des')
    expect(weekRangeLabel(dec[0])).toBe('1–6 Des')
    expect(weekOptions('2026-12')[2]).toEqual({ value: dec[1].start, label: 'Minggu 2 (7–13 Des)' })
    expect(weekOptions('2026-12')[0]).toEqual({ value: 'all', label: 'Semua minggu' })
  })
  it('lists 24 months back and keeps a selected month outside that range', () => {
    const opts = monthOptions('2026-12', '2026-12')
    expect(opts[0].value).toBe('2027-01')
    expect(opts.some((o) => o.value === '2024-12')).toBe(true)
    expect(monthOptions('2026-12', '2020-01').some((o) => o.value === '2020-01')).toBe(true)
  })
  it('heads: week columns carry Minggu n, range and Kini; group columns the short and long names', () => {
    const m = run([outlet()])
    const heads = columnHeads(m, M)
    expect(heads[0]).toMatchObject({ title: 'Minggu 1', sub: '1–4 Okt', isCurrent: false })
    expect(heads[2]).toMatchObject({ title: 'Minggu 3', isCurrent: true })
    const g = columnHeads(run([outlet()], { columns: 'group' }), M)
    expect(g.map((h) => [h.title, h.sub])).toEqual([['S-K', 'Senin–Kamis'], ['J', 'Jumat'], ['S', 'Sabtu'], ['M', 'Hari Minggu']])
    expect(totalSub(m)).toBe('1–31 Okt')
    expect(totalSub(run([outlet()], { week: '2026-10-12' }))).toBe('12–18 Okt')
  })
})

describe('header and scope', () => {
  it('shows the data date, capped at the month end, and drops it without rows or for a future month', () => {
    const o = [outlet()]
    expect(headerMeta(M, run(o), o, '2026-10')).toBe('Oktober 2026 · botol · data s.d. 15 Oktober 2026')
    expect(headerMeta('2026-09', run(o, { month: '2026-09' } as never), o, '2026-10')).toBe('September 2026 · botol · data s.d. 30 September 2026')
    expect(headerMeta(M, run([]), [], '2026-10')).toBe('Oktober 2026 · botol')
    expect(headerMeta('2026-11', run(o, { month: '2026-11' } as never), o, '2026-10')).toBe('November 2026 · botol')
  })
  it('words the scope line', () => {
    expect(scopeLine({ activeName: null, coverageCount: null })).toBe('Cakupan: Semua outlet · mengikuti pilihan di header')
    expect(scopeLine({ activeName: 'Outlet A', coverageCount: null })).toBe('Cakupan: Outlet A · mengikuti pilihan di header')
    expect(scopeLine({ activeName: 'Outlet A', coverageCount: 3 })).toBe('Cakupan: Semua outlet Anda (3)')
  })
})

describe('coverageCountOf', () => {
  const cov = (outletIds: string[], allOutlets = false) => ({ outletIds, allOutlets, canSwitch: true, allowCombined: allOutlets })
  it('counts the outlets of a manager who covers several but not all', () => {
    expect(coverageCountOf('manager', cov(['x', 'y', 'z']))).toBe(3)
    expect(coverageCountOf('manager', cov(['x']))).toBeNull()
    expect(coverageCountOf('manager', cov([], true))).toBeNull()
    expect(coverageCountOf('admin', cov(['x', 'y']))).toBeNull()
  })
})

describe('tiles', () => {
  it('s.d. hari ini: percentage, actual with the running note, target and the month target', () => {
    const t = tiles(run([outlet()]), 'toDate', { month: M, week: 'all', group: 'all' })
    expect(t.map((x) => x.label)).toEqual(['Pencapaian', 'Aktual', 'Target s.d. hari ini', 'Target sebulan'])
    expect(t[0]).toMatchObject({ value: '49,5%', note: 'Aktual ÷ target s.d. hari ini' })
    expect(t[1]).toMatchObject({ value: '100 botol', note: 'Hari ini berjalan: 11 botol di 1 outlet, belum dihitung' })
    expect(t[2]).toMatchObject({ value: '202 botol', note: '0 dari 1 outlet sudah tutup hari ini' })
    expect(t[3]).toMatchObject({ value: '451 botol', note: 'Semua tanggal, 1–31 Oktober' })
  })
  it('closed today has no running note', () => {
    const t = tiles(run([outlet({ todayClosed: true })]), 'toDate', { month: M, week: 'all', group: 'all' })
    expect(t[1].note).toBeUndefined()
    expect(t[2].note).toBe('1 dari 1 outlet sudah tutup hari ini')
  })
  it('a missing target shows a dash and a count', () => {
    const t = tiles(run([outlet({ target: undefined })]), 'toDate', { month: M, week: 'all', group: 'all' })
    expect(t[0]).toMatchObject({ value: '—', note: '1 outlet belum diatur' })
    expect(t[2].value).toBe('—')
    expect(t[3].value).toBe('—')
  })
  it('full basis and filters rename the target tiles', () => {
    const t = tiles(run([outlet()], { basis: 'full', week: '2026-10-05' }), 'full', { month: M, week: '2026-10-05', group: 'all' })
    expect(t[0].note).toBe('Aktual ÷ target penuh')
    expect(t[2].label).toBe('Target penuh')
    expect(t[3]).toMatchObject({ label: 'Target penuh pilihan', value: '101 botol', note: 'Minggu 2, 5–11 Okt' })
    const g = tiles(run([outlet()], { group: 'friday' }), 'toDate', { month: M, week: 'all', group: 'friday' })
    expect(g[3].note).toBe('Semua tanggal, 1–31 Oktober · J')
  })
  it('groups thousands with a dot', () => {
    const big = outlet({ target: { ...P, monThu: 100, friday: 100, saturday: 100, sunday: 100 } })
    expect(tiles(run([big]), 'toDate', { month: M, week: 'all', group: 'all' })[3].value).toBe('3.100 botol')
  })
})

describe('cellText', () => {
  const cell = (over: Partial<ReturnType<typeof run>['total']>) => ({ target: 10, actual: 12, pct: 1.2, countedDays: 3, unset: 0, ...over })
  it('formats target, actual and percentage and flags a reached target', () => {
    expect(cellText(cell({ pct: 1.139, actual: 41, target: 36 }), 'toDate')).toEqual({ target: '36', actual: '41', pct: '113,9%', reached: true })
    expect(cellText(cell({ pct: 1, actual: 10 }), 'toDate').reached).toBe(true)
    expect(cellText(cell({ pct: 0.966 }), 'toDate')).toMatchObject({ pct: '96,6%', reached: false })
    expect(cellText(cell({ pct: -0.2, actual: -2 }), 'toDate')).toMatchObject({ actual: '-2', pct: '-20,0%', reached: false })
  })
  it('no counted day: dashes, but the full basis still shows the target', () => {
    const none = cell({ countedDays: 0, pct: null, actual: 0, target: 36 })
    expect(cellText(none, 'toDate')).toEqual({ target: '—', actual: '—', pct: '—', reached: false })
    expect(cellText(none, 'full')).toEqual({ target: '36', actual: '—', pct: '—', reached: false })
  })
  it('unset wins for the target text; a null target with nothing unset is a dash', () => {
    expect(cellText(cell({ target: null, unset: 2, pct: null }), 'toDate').target).toBe('belum diatur')
    expect(cellText(cell({ target: null, unset: 0, pct: null, countedDays: 0, actual: 0 }), 'full').target).toBe('—')
  })
})

describe('export', () => {
  const m = run([outlet({ startDate: '2026-10-09' }), outlet({ outletId: 'b', outletName: 'Outlet B', target: undefined })], { week: '2026-10-12' })
  const heads = columnHeads(m, M)
  it('has one header row per outlet plus the total row, in the order shown', () => {
    const rows = exportRows(m, heads, 'toDate')
    expect(Object.keys(rows[0])).toEqual(['Outlet', 'Minggu 3 Target', 'Minggu 3 Aktual', 'Minggu 3 %', 'Total Target', 'Total Aktual', 'Total %'])
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ Outlet: 'Outlet A (mulai 9 Okt)', 'Minggu 3 Target': 36, 'Minggu 3 Aktual': 0, 'Minggu 3 %': '0,0%' })
    expect(rows[1]).toMatchObject({ Outlet: 'Outlet B', 'Minggu 3 Target': 'belum diatur', 'Minggu 3 %': '—' })
    expect(rows[2]).toMatchObject({ Outlet: 'Total 2 outlet', 'Minggu 3 Target': 'belum diatur' })
  })
  it('summarises the filters', () => {
    expect(exportFilterSummary({ month: M, week: '2026-10-12', group: 'friday', basis: 'full', columns: 'group', scope: 'Outlet A' })).toEqual([
      'Oktober 2026', 'Minggu 3 (12–18 Okt)', 'J (Jumat)', 'Penuh', 'Per kelompok hari', 'Outlet A',
    ])
  })
})
