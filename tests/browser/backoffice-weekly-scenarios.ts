// Laporan > Pencapaian Mingguan on the synthetic API (no real backend), month 2026-10 opened with ?bulan= so nothing
// depends on the real date: each outlet's own "today" in the stub decides which days count.
//
// BO-WEEKLY: opens from the chooser; the matrix shows the expected target / actual / % per outlet, per column and in
// the footer; Kelompok hari, Kolom, Target and Minggu change the numbers WITHOUT a new report request; Unduh CSV header
// and rows; Atur target saves only the edited outlet with its version and the report then shows it.
// BO-WEEKLY-TARGET: a slow save switches the grid, month and copy off; leaving during it waits and the report then
// shows the new target; a 409 keeps the typed value and offers Muat ulang; a double click on Ya sends one PUT.
//
// Expected numbers are computed below with this file's own copy of the rules (calendar weeks Monday-Sunday clipped to
// the month, day groups, start date, counted days, exceptions), never imported from the app, so a bug in the app's
// calculation cannot hide itself. All outlet names and numbers are invented.
import { expect, type Locator } from '@playwright/test'
import type { ScenarioPage } from './fixture'
import { deepLink, navItem, openBackoffice, openTab } from './fixture'
import { BO_SHOT_VIEWPORTS, captureShot, type ShotViewport } from './shots'

const MONTH = '2026-10'
const OUTLET = { satu: '00000000-0000-4000-8f6d-0000000000a1', dua: '00000000-0000-4000-8f6d-0000000000a2', tiga: '00000000-0000-4000-8f6d-0000000000a3', empat: '00000000-0000-4000-8f6d-0000000000a4' }
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
const SHOTS: readonly ShotViewport[] = ['bo-1024', ...BO_SHOT_VIEWPORTS]
const WEEKLY_HASH = `#/laporan/pencapaian-mingguan?bulan=${MONTH}`

// ---- the rules, restated -------------------------------------------------------------------------------------------

type Group = 'monThu' | 'friday' | 'saturday' | 'sunday'
const GROUPS: readonly Group[] = ['monThu', 'friday', 'saturday', 'sunday']
const SHORT: Record<Group, string> = { monThu: 'S-K', friday: 'J', saturday: 'S', sunday: 'M' }
interface Plan { monThu: number; friday: number; saturday: number; sunday: number; overrides: Record<string, number> }
interface Out { id: string; name: string; start?: string; today: string; closed: boolean; target?: Plan; bottles: Record<string, number> }

const DAY_MS = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
const groupOf = (d: string): Group => (dow(d) === 5 ? 'friday' : dow(d) === 6 ? 'saturday' : dow(d) === 0 ? 'sunday' : 'monThu')
const monthDays = (m: string) => Array.from({ length: new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate() }, (_, i) => `${m}-${pad(i + 1)}`)
const mondayOf = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - ((dow(d) + 6) % 7) * DAY_MS).toISOString().slice(0, 10)
function weeksOf(m: string): { start: string; dates: string[] }[] {
  const by = new Map<string, string[]>()
  for (const d of monthDays(m)) by.set(mondayOf(d), [...(by.get(mondayOf(d)) ?? []), d])
  return [...by.entries()].map(([start, dates]) => ({ start, dates }))
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const planned = (p: Plan, d: string) => (d in p.overrides ? p.overrides[d] : p[groupOf(d)])
/** Sepekan penuh and Sebulan as the editor prints them. */
const weekFull = (p: Plan) => p.monThu * 4 + p.friday + p.saturday + p.sunday
const monthTotal = (p: Plan, m: string) => sum(monthDays(m).map((d) => planned({ ...p, overrides: {} }, d)))
const fmt = (n: number) => n.toLocaleString('id-ID')
const DASH = '—'

interface Cell { target: number | null; actual: number; counted: number; unset: number }
function cell(o: Out, dates: string[], full: boolean): Cell {
  const inScope = dates.filter((d) => !o.start || d >= o.start)
  const counted = inScope.filter((d) => d < o.today || (d === o.today && o.closed))
  const days = full ? inScope : counted
  return {
    target: o.target ? sum(days.map((d) => planned(o.target!, d))) : null,
    actual: sum(counted.map((d) => o.bottles[d] ?? 0)),
    counted: counted.length,
    unset: !o.target && inScope.length > 0 ? 1 : 0,
  }
}
function combine(cs: Cell[]): Cell {
  const unset = sum(cs.map((c) => c.unset))
  return { target: unset > 0 ? null : sum(cs.map((c) => c.target ?? 0)), actual: sum(cs.map((c) => c.actual)), counted: sum(cs.map((c) => c.counted)), unset }
}
const ratio = (c: Cell): number | null => (c.target === null || c.target <= 0 || c.counted <= 0 ? null : c.actual / c.target)
/** One decimal; a target missed by a bottle never prints 100. */
function pctNumber(r: number): number {
  const rounded = Math.round(r * 1000) / 10
  return r < 1 && rounded >= 100 ? 99.9 : rounded
}
function texts(c: Cell, full: boolean): [string, string, string] {
  const r = ratio(c)
  return [
    c.unset === 0 && c.target !== null && (c.counted > 0 || full) ? fmt(c.target) : DASH,
    c.counted > 0 ? fmt(c.actual) : DASH,
    r === null ? DASH : `${pctNumber(r).toFixed(1).replace('.', ',')}%${r >= 1 ? ' target tercapai' : ''}`,
  ]
}

interface View { week: string; group: Group | 'all'; full: boolean; byGroup: boolean }
const DEFAULT_VIEW: View = { week: 'all', group: 'all', full: false, byGroup: false }
function tableOf(outlets: Out[], v: View) {
  const all = monthDays(MONTH)
  const weeks = weeksOf(MONTH)
  const picked = weeks.find((w) => w.start === v.week)
  const inGroup = (d: string) => v.group === 'all' || groupOf(d) === v.group
  const cols = v.byGroup
    ? GROUPS.filter((g) => v.group === 'all' || g === v.group).map((g) => ({ title: SHORT[g], dates: (picked ? picked.dates : all).filter((d) => groupOf(d) === g) }))
    : weeks.flatMap((w, i) => (picked && picked.start !== w.start ? [] : [{ title: `Minggu ${i + 1}`, dates: w.dates.filter(inGroup) }]))
  const allDates = cols.flatMap((c) => c.dates)
  const rows = outlets
    .filter((o) => o.start && o.start <= all[all.length - 1])
    .map((o) => ({ o, cells: [...cols.map((c) => cell(o, c.dates, v.full)), cell(o, allDates, v.full)] }))
  const footer = [...cols.map((_, i) => combine(rows.map((r) => r.cells[i]))), combine(rows.map((r) => r.cells[r.cells.length - 1]))]
  return { titles: cols.map((c) => c.title), rows, footer }
}

// ---- fixtures ------------------------------------------------------------------------------------------------------

const SATU_PLAN: Plan = { monThu: 10, friday: 12, saturday: 20, sunday: 15, overrides: { '2026-10-09': 30 } }
const DUA_PLAN: Plan = { monThu: 5, friday: 6, saturday: 8, sunday: 7, overrides: {} }
const TIGA_PLAN: Plan = { monThu: 9, friday: 11, saturday: 16, sunday: 12, overrides: {} }

const SATU_BOTTLES = {
  '2026-10-01': 8, '2026-10-02': 12, '2026-10-03': 24, '2026-10-04': 15, '2026-10-05': 10, '2026-10-06': 9, '2026-10-07': 11,
  '2026-10-08': 10, '2026-10-09': 25, '2026-10-10': 22, '2026-10-11': 14, '2026-10-12': 10, '2026-10-13': 7, '2026-10-14': 5,
}
const DUA_BOTTLES = { '2026-10-09': 3, '2026-10-10': 6, '2026-10-11': 7, '2026-10-12': 5, '2026-10-13': 4, '2026-10-14': 6, '2026-10-15': 5 }
const TIGA_BOTTLES = { '2026-10-01': 2, '2026-10-05': 4, '2026-10-13': 3, '2026-10-14': 3 }

/** Satu: running day; Dua: first sale on the 10th, today closed; Tiga: no target yet; Empat: never sold. */
function outlets(targets: { satu?: Plan; dua?: Plan; tiga?: Plan }): Out[] {
  return [
    { id: OUTLET.satu, name: 'MV Outlet Satu', start: '2026-09-01', today: '2026-10-14', closed: false, target: targets.satu, bottles: SATU_BOTTLES },
    { id: OUTLET.dua, name: 'MV Outlet Dua', start: '2026-10-10', today: '2026-10-15', closed: true, target: targets.dua, bottles: DUA_BOTTLES },
    { id: OUTLET.tiga, name: 'MV Outlet Tiga', start: '2026-09-15', today: '2026-10-14', closed: false, target: targets.tiga, bottles: TIGA_BOTTLES },
    { id: OUTLET.empat, name: 'MV Outlet Empat', today: '2026-10-14', closed: false, target: undefined, bottles: {} },
  ]
}
const reportOutlet = (o: Out) => ({
  outletId: o.id, outletName: o.name, ...(o.start ? { startDate: o.start } : {}), today: o.today, todayClosed: o.closed,
  ...(o.target ? { target: o.target } : {}), bottles: o.bottles,
})

// ---- page helpers --------------------------------------------------------------------------------------------------

const matrix = (page: ScenarioPage) => page.getByRole('table', { name: 'Pencapaian Mingguan per outlet' })
const rowOf = (page: ScenarioPage, name: RegExp): Locator => matrix(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })
const tile = (page: ScenarioPage, label: string): Locator =>
  page.getByRole('group', { name: 'Ringkasan pencapaian' }).locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]')

/** The matrix as printed (column titles, every outlet row, footer) against the one computed here. */
async function expectMatrix(page: ScenarioPage, data: Out[], v: View) {
  const exp = tableOf(data, v)
  const heads = matrix(page).locator('thead tr').first().locator('th[scope="colgroup"]')
  await expect(heads).toHaveCount(exp.titles.length + 1)
  const printed = await heads.allTextContents()
  exp.titles.forEach((t, i) => check(printed[i].startsWith(t), `column ${i} is "${printed[i]}", expected it to start with ${t}`))
  check(printed[printed.length - 1].startsWith('Total'), 'last column is not Total')
  for (const r of exp.rows) {
    await expect(rowOf(page, new RegExp(`^${r.o.name}`)).getByRole('cell'), r.o.name).toHaveText(r.cells.flatMap((c) => texts(c, v.full)))
  }
  await expect(rowOf(page, /^Total \d+ outlet/).getByRole('cell'), 'footer').toHaveText(exp.footer.flatMap((c) => texts(c, v.full)))
  return exp
}

async function openWeekly(page: ScenarioPage, hash: string) {
  await openBackoffice(page)
  await openTab(page, 'reports', 'weekly')
  await deepLink(page, hash)
}

const reportRequests = (calls: string[], month = MONTH) => calls.filter((m) => m === month).length

/** The shared stub. `weeklyCalls` lists the month of every report request. */
interface Stub {
  weeklyCalls: string[]
  puts: any[]
  sizePuts: any[]
}

// ---- BO-WEEKLY -----------------------------------------------------------------------------------------------------

export const weeklyReportFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const stub: Stub = { weeklyCalls: [], puts: [], sizePuts: [] }
  const state = { tigaTarget: undefined as Plan | undefined, tigaVersion: 0 }
  const current = () => outlets({ satu: SATU_PLAN, dua: DUA_PLAN, tiga: state.tigaTarget })

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: current().map((o) => ({ id: o.id, name: o.name, isActive: true, timezone: 'Asia/Jakarta' })) } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/reports/weekly-achievement')) {
      const month = url.searchParams.get('month') ?? ''
      stub.weeklyCalls.push(month)
      const rows = month === MONTH ? current().map(reportOutlet) : []
      return route.fulfill({ json: { data: { month, outlets: rows, unclassifiedSizes: month === MONTH ? ['30 ml'] : [] } } })
    }
    if (path.endsWith('/bottle-targets')) {
      const month = url.searchParams.get('month') ?? MONTH
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON()
        stub.puts.push(body)
        state.tigaTarget = body.items[0].target
        state.tigaVersion += 1
      }
      const row = (o: Out, version: number) => ({
        outletId: o.id, outletName: o.name, onPos: !!o.start, version, ...(o.target ? { target: o.target, updatedAt: '2026-10-12T03:05:00Z', updatedByName: 'MV Admin' } : {}),
      })
      const versions: Record<string, number> = { [OUTLET.satu]: 3, [OUTLET.dua]: 1, [OUTLET.tiga]: state.tigaVersion, [OUTLET.empat]: 0 }
      return route.fulfill({ json: { data: { month, outlets: current().map((o) => row(o, versions[o.id])) } } })
    }
    if (path.endsWith('/bottle-sizes')) return route.fulfill({ json: { data: [{ size: '30 ml', variantCount: 4 }, { size: '50 ml', variantCount: 3, countsAsBottle: true }] } })
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })

  // Opened from the chooser, then on a fixed month.
  await openWeekly(page, WEEKLY_HASH)
  await matrix(page).waitFor()
  check(stub.weeklyCalls.includes(MONTH), 'no report request for the opened month')
  results.push({ step: 'opened-from-chooser' })

  // Header, notices and tiles; Tiga has no target, so every total target and percentage is a dash.
  let data = current()
  let exp = await expectMatrix(page, data, DEFAULT_VIEW)
  const latestToday = data.filter((o) => o.start).map((o) => o.today).sort().pop()!
  await expect(page.getByText(`Oktober 2026 · botol · data s.d. ${+latestToday.slice(8)} Oktober 2026`, { exact: true })).toBeVisible()
  await expect(page.getByText('1 outlet belum diatur targetnya: MV Outlet Tiga. Persentase total belum bisa dihitung.')).toBeVisible()
  await expect(page.getByText('1 ukuran baru belum diatur: 30 ml. Penjualannya belum dihitung.')).toBeVisible()
  await expect(page.getByText('1 outlet belum di POS', { exact: true })).toBeVisible()
  await expect(rowOf(page, /^MV Outlet Dua/).getByRole('rowheader')).toContainText('mulai 10 Okt')
  await expect(rowOf(page, /^MV Outlet Tiga/).getByRole('rowheader')).toContainText('target belum diatur')
  const total = exp.footer[exp.footer.length - 1]
  await expect(tile(page, 'Pencapaian')).toHaveText(DASH)
  await expect(tile(page, 'Aktual')).toHaveText(`${fmt(total.actual)} botol`)
  await expect(tile(page, 'Target s.d. hari ini')).toHaveText(DASH)
  await expect(tile(page, 'Target sebulan')).toHaveText(DASH)
  const open = data.filter((o) => o.start && !o.closed)
  await expect(page.getByText(`Hari ini berjalan: ${fmt(sum(open.map((o) => o.bottles[o.today] ?? 0)))} botol di ${open.length} outlet, belum dihitung`)).toBeVisible()
  await expect(page.getByText(`${data.filter((o) => o.start && o.closed).length} dari 3 outlet sudah tutup hari ini`)).toBeVisible()
  results.push({ step: 'default-matrix', total: texts(total, false) })

  // Kelompok hari, Kolom, Target and Minggu are computed in the browser: no new report request.
  const before = stub.weeklyCalls.length
  const pick = async (label: string, value: string) => page.getByLabel(label, { exact: true }).selectOption(value)
  await pick('Kelompok hari', 'friday')
  await expectMatrix(page, data, { ...DEFAULT_VIEW, group: 'friday' })
  await pick('Kolom', 'group')
  await expectMatrix(page, data, { ...DEFAULT_VIEW, group: 'friday', byGroup: true })
  await pick('Kelompok hari', 'all')
  const grouped = await expectMatrix(page, data, { ...DEFAULT_VIEW, byGroup: true })
  check(grouped.titles.join('/') === 'S-K/J/S/M', `group columns ${grouped.titles}`)
  await expect(matrix(page).locator('thead tr').first().locator('th[scope="colgroup"]').nth(1)).toContainText('Jumat')
  await pick('Kolom', 'week')
  await pick('Minggu', '2026-10-12')
  await pick('Target', 'full')
  await expectMatrix(page, data, { ...DEFAULT_VIEW, week: '2026-10-12', full: true })
  await expect(tile(page, 'Target penuh pilihan')).toBeVisible()
  await pick('Target', 'toDate')
  await pick('Minggu', 'all')
  await expectMatrix(page, data, DEFAULT_VIEW)
  check(stub.weeklyCalls.length === before, `filters sent ${stub.weeklyCalls.length - before} report request(s)`)
  results.push({ step: 'filters-without-request' })

  await captureShot(page, 'pencapaian-mingguan-matrix', SHOTS)

  // Atur target: only Tiga is edited, so only Tiga is sent, with the version that was read.
  await page.getByRole('button', { name: 'Atur target', exact: true }).first().click()
  const field = (name: string, g: Group) => page.getByLabel(new RegExp(`^${name}, ${SHORT[g]} `))
  await field('MV Outlet Tiga', 'monThu').waitFor()
  await expect(field('MV Outlet Satu', 'monThu')).toHaveValue('10')
  await expect(field('MV Outlet Dua', 'friday')).toHaveValue('6')
  for (const g of GROUPS) await field('MV Outlet Tiga', g).fill(String(TIGA_PLAN[g]))
  await page.getByRole('button', { name: 'Simpan perubahan' }).click()
  await expect(page.getByText('Target disimpan.')).toBeVisible()
  check(stub.puts.length === 1, `${stub.puts.length} saves sent`)
  expect(stub.puts[0]).toEqual({ month: MONTH, items: [{ outletId: OUTLET.tiga, version: 0, target: TIGA_PLAN }] })
  await expect(field('MV Outlet Tiga', 'monThu')).toHaveValue('9')
  results.push({ step: 'save-only-edited-outlet', body: stub.puts[0] })

  // Back on the report: it read again and Tiga now has numbers, the notice is gone and the footer is complete.
  const reads = reportRequests(stub.weeklyCalls)
  await page.getByRole('button', { name: 'Kembali ke Pencapaian Mingguan' }).click()
  await matrix(page).waitFor()
  await expect.poll(() => reportRequests(stub.weeklyCalls)).toBe(reads + 1)
  data = current()
  exp = await expectMatrix(page, data, DEFAULT_VIEW)
  await expect(page.getByText(/outlet belum diatur targetnya/)).toHaveCount(0)
  const done = exp.footer[exp.footer.length - 1]
  check(done.unset === 0 && done.target !== null && ratio(done) !== null, 'the complete total has no percentage')
  await expect(tile(page, 'Pencapaian')).toHaveText(`${pctNumber(ratio(done)!).toFixed(1).replace('.', ',')}%`)
  await expect(tile(page, 'Target s.d. hari ini')).toHaveText(`${fmt(done.target!)} botol`)
  const monthCells = data.filter((o) => o.start).map((o) => cell(o, monthDays(MONTH), true))
  await expect(tile(page, 'Target sebulan')).toHaveText(`${fmt(sum(monthCells.map((c) => c.target ?? 0)))} botol`)
  results.push({ step: 'report-after-save', total: texts(done, false) })

  // Unduh CSV: header = the printed columns, one line per outlet plus the total, values as the matrix prints them.
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh CSV', exact: true }).click()
  const download = await waiting
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream()) as AsyncIterable<Buffer>) chunks.push(chunk)
  const lines = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean)
  check(/^pencapaian-mingguan_2026-10_.+_\d{4}-\d{2}-\d{2}\.csv$/.test(download.suggestedFilename()), `file name ${download.suggestedFilename()}`)
  const titles = [...exp.titles, 'Total']
  const header = ['Outlet', ...titles.flatMap((t) => [`${t} Target`, `${t} Aktual`, `${t} %`])].join(',')
  check(lines[0] === header, `csv header ${lines[0]}`)
  check(lines.length === exp.rows.length + 2, `csv lines ${lines.length}`)
  const csvLine = (name: string, cells: Cell[]) =>
    [name, ...cells.flatMap((c) => {
      const [t, a] = texts(c, false)
      const r = ratio(c)
      return [t === DASH ? DASH : String(c.target), a === DASH ? DASH : String(c.actual), r === null ? DASH : String(pctNumber(r))]
    })].join(',')
  check(lines[1] === csvLine('MV Outlet Satu', exp.rows[0].cells), `csv Satu ${lines[1]}`)
  check(lines[2] === csvLine('MV Outlet Dua (mulai 10 Okt)', exp.rows[1].cells), `csv Dua ${lines[2]}`)
  check(lines[lines.length - 1] === csvLine('Total 3 outlet', exp.footer), `csv total ${lines[lines.length - 1]}`)
  results.push({ step: 'csv', file: download.suggestedFilename() })
  return results
}

// ---- BO-WEEKLY-TARGET ----------------------------------------------------------------------------------------------

/** A request held until the scenario lets it go. */
function gate() {
  let release!: () => void
  const open = new Promise<void>((r) => { release = r })
  return { open, release }
}

export const weeklyTargetFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const stub: Stub = { weeklyCalls: [], puts: [], sizePuts: [] }
  // Version and plan per outlet as the server holds them; Dua starts without a target.
  const server = {
    [OUTLET.satu]: { version: 2, target: SATU_PLAN as Plan | undefined },
    [OUTLET.dua]: { version: 0, target: undefined as Plan | undefined },
  }
  let hold: ReturnType<typeof gate> | null = null
  let conflictNext = false
  let sizes = [{ size: '30 ml', variantCount: 4 } as { size: string; variantCount: number; countsAsBottle?: boolean }, { size: '50 ml', variantCount: 3, countsAsBottle: true }]
  let sizeHold: ReturnType<typeof gate> | null = null
  const current = (): Out[] => outlets({ satu: server[OUTLET.satu].target, dua: server[OUTLET.dua].target }).filter((o) => o.id === OUTLET.satu || o.id === OUTLET.dua)
  const month = () => ({
    month: MONTH,
    outlets: current().map((o) => ({
      outletId: o.id, outletName: o.name, onPos: true, version: server[o.id].version,
      ...(o.target ? { target: o.target, updatedAt: '2026-10-12T03:05:00Z', updatedByName: 'MV Admin' } : {}),
    })),
  })

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const put = route.request().method() === 'PUT'
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: current().map((o) => ({ id: o.id, name: o.name, isActive: true, timezone: 'Asia/Jakarta' })) } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/reports/weekly-achievement')) {
      const m = url.searchParams.get('month') ?? ''
      stub.weeklyCalls.push(m)
      const unclassified = sizes.filter((s) => s.countsAsBottle === undefined).map((s) => s.size)
      return route.fulfill({ json: { data: { month: m, outlets: m === MONTH ? current().map(reportOutlet) : [], unclassifiedSizes: unclassified } } })
    }
    if (path.endsWith('/bottle-targets') && !put) return route.fulfill({ json: { data: month() } })
    if (path.endsWith('/bottle-targets')) {
      const body = route.request().postDataJSON()
      stub.puts.push(body)
      if (hold) await hold.open
      const item = body.items[0]
      if (conflictNext) {
        // Someone else saved Satu first: the server now holds 12 for S-K and refuses this whole save.
        conflictNext = false
        server[OUTLET.satu] = { version: server[OUTLET.satu].version + 1, target: { ...SATU_PLAN, monThu: 12 } }
        return route.fulfill({ status: 409, json: { error: 'Target outlet ini sudah diubah orang lain. Muat ulang.' } })
      }
      if (item.version !== server[item.outletId as string].version) return route.fulfill({ status: 409, json: { error: 'Versi usang.' } })
      server[item.outletId as string] = { version: item.version + 1, target: item.target }
      return route.fulfill({ json: { data: month() } })
    }
    if (path.endsWith('/bottle-sizes') && !put) return route.fulfill({ json: { data: sizes } })
    if (path.endsWith('/bottle-sizes')) {
      const body = route.request().postDataJSON()
      stub.sizePuts.push(body)
      if (sizeHold) await sizeHold.open
      sizes = sizes.map((s) => (s.size === body.size ? { ...s, countsAsBottle: body.countsAsBottle } : s))
      return route.fulfill({ json: { data: sizes } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })

  const field = (name: string, g: Group) => page.getByLabel(new RegExp(`^${name}, ${SHORT[g]} `))
  const allFields = page.getByRole('textbox', { name: /^MV Outlet .+, (S-K|J|S|M) / })
  const save = page.getByRole('button', { name: 'Simpan perubahan' })
  const editor = async (hash: string) => {
    await deepLink(page, hash)
    await field('MV Outlet Dua', 'monThu').waitFor()
  }

  await openWeekly(page, WEEKLY_HASH)
  await matrix(page).waitFor()
  await editor(`${WEEKLY_HASH}&layar=target`)
  await captureShot(page, 'pencapaian-mingguan-atur-target', SHOTS)

  // 1. A slow save: the grid, the month and the copy button are off while it runs; afterwards the saved value shows.
  hold = gate()
  const first = { monThu: 6, friday: 6, saturday: 9, sunday: 8 }
  for (const g of GROUPS) await field('MV Outlet Dua', g).fill(String(first[g]))
  await save.click()
  await expect.poll(() => stub.puts.length).toBe(1)
  await expect(allFields.first()).toBeDisabled()
  for (const f of await allFields.all()) await expect(f).toBeDisabled()
  await expect(page.getByLabel('Bulan', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Salin dari bulan lalu' })).toBeDisabled()
  hold.release()
  hold = null
  await expect(page.getByText('Target disimpan.')).toBeVisible()
  for (const f of await allFields.all()) await expect(f).toBeEnabled()
  await expect(page.getByLabel('Bulan', { exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Salin dari bulan lalu' })).toBeEnabled()
  await expect(field('MV Outlet Dua', 'saturday')).toHaveValue('9')
  const duaRow = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /^MV Outlet Dua/ }) })
  const saved: Plan = { ...first, overrides: {} }
  await expect(duaRow.getByRole('cell').nth(4)).toHaveText(fmt(weekFull(saved)))
  await expect(duaRow.getByRole('cell').nth(5)).toHaveText(fmt(monthTotal(saved, MONTH)))
  await expect(page.getByText('Terakhir diubah oleh MV Admin', { exact: false })).toBeVisible()
  expect(stub.puts[0]).toEqual({ month: MONTH, items: [{ outletId: OUTLET.dua, version: 0, target: saved }] })
  results.push({ step: 'slow-save', body: stub.puts[0] })

  // 2. Leaving during a slow save waits for it (no question), then the report reads again and shows the new target.
  hold = gate()
  await field('MV Outlet Dua', 'monThu').fill('7')
  await save.click()
  await expect.poll(() => stub.puts.length).toBe(2)
  await page.getByRole('button', { name: 'Kembali ke Pencapaian Mingguan' }).click()
  await expect(field('MV Outlet Dua', 'monThu')).toBeVisible()
  check((await page.getByRole('alertdialog').count()) === 0, 'a discard question was asked while the save was running')
  await expect(page.getByText('Menunggu simpan selesai sebelum keluar…')).toBeVisible()
  check(page.url().includes('layar=target'), 'left the editor before the save finished')
  const reads = reportRequests(stub.weeklyCalls)
  hold.release()
  hold = null
  await matrix(page).waitFor()
  await expect.poll(() => reportRequests(stub.weeklyCalls)).toBeGreaterThan(reads)
  check((await page.getByRole('alertdialog').count()) === 0, 'a discard question was asked after the save')
  await expectMatrix(page, current(), DEFAULT_VIEW)
  const afterLeave = current().find((o) => o.id === OUTLET.dua)!.target!
  check(afterLeave.monThu === 7, 'the server did not store the second save')
  results.push({ step: 'leave-during-save', target: afterLeave })

  // 3. A 409: the typed value stays, nothing of the save is stored, and Muat ulang is offered.
  await editor(`${WEEKLY_HASH}&layar=target`)
  conflictNext = true
  await field('MV Outlet Satu', 'monThu').fill('11')
  await save.click()
  const alert = page.getByRole('alert').filter({ hasText: 'sudah diubah orang lain' })
  await expect(alert).toBeVisible()
  await expect(field('MV Outlet Satu', 'monThu')).toHaveValue('11')
  await expect(save).toBeDisabled()
  const reload = page.getByRole('button', { name: 'Muat ulang', exact: true })
  await expect(reload).toBeVisible()
  check(stub.puts[stub.puts.length - 1].items[0].version === 2, 'the refused save did not carry the version that was read')
  await reload.click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Muat ulang', exact: true }).click()
  await expect(field('MV Outlet Satu', 'monThu')).toHaveValue('12')
  await expect(alert).toHaveCount(0)
  results.push({ step: 'conflict-keeps-typed-value-and-reloads' })

  // 4. Ukuran botol: a double click on Ya sends exactly one PUT.
  await deepLink(page, `${WEEKLY_HASH}&layar=ukuran`)
  const row = page.locator('[data-size-row="30 ml"]')
  await row.waitFor()
  await captureShot(page, 'pencapaian-mingguan-ukuran-botol', SHOTS)
  sizeHold = gate()
  await row.getByRole('button', { name: 'Ya', exact: true }).dblclick()
  await expect.poll(() => stub.sizePuts.length).toBe(1)
  await expect(row.getByRole('switch')).toBeDisabled()
  sizeHold.release()
  sizeHold = null
  await expect(row.getByRole('switch', { name: '30 ml: dihitung sebagai botol' })).toBeChecked()
  await expect(row.getByRole('switch')).toBeEnabled()
  check(stub.sizePuts.length === 1, `${stub.sizePuts.length} size saves sent`)
  expect(stub.sizePuts[0]).toEqual({ size: '30 ml', countsAsBottle: true })
  results.push({ step: 'double-click-ya-one-put' })
  return results
}
