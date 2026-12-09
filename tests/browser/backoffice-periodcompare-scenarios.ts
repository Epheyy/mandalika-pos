// Laporan > Bandingkan Periode: the request carries A = 1st of this month..today and B = the same days last month,
// the tiles show A/B with a green up and a red down change, Per outlet shows under Semua Outlet, Cari produk narrows
// the product rows, Periode B "Tahun lalu" changes bFrom/bTo in the next request, and Unduh CSV (produk) saves a file
// whose header row is the export column order. Also captures Jam Ramai at the same width for the design-fidelity
// side by side (synthetic API, no real backend).
// Expected B is computed here with its own copy of the owner's rule (not imported from the app, so a helper bug cannot
// hide itself): both ends move by whole months and clamp to the target month's last day; B's end becomes the target
// month's LAST day only when A is whole months (A.from is day 1 and A.to is the last day of its month).
import { expect } from '@playwright/test'
import type { ScenarioPage } from './fixture'
import { openReport, openBackoffice, openTab } from './fixture'
import { SHOT_VIEWPORTS, captureShot } from './shots'

const OUTLET_A = '00000000-0000-4000-8f6d-0000000000a1'
const OUTLET_B = '00000000-0000-4000-8f6d-0000000000a2'
// Column order of toCompareProductExport (apps/backoffice/src/screens/reports/periodCompare.ts).
const EXPORT_HEADER = 'Produk,Qty A,Qty B,Penjualan A,Penjualan B,Selisih,% perubahan'
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }

// A beats B on sales, basket and items (green) and loses on transactions (red). Outlet 2 has only refunds in B.
const REPORT = {
  a: { dateFrom: '', dateTo: '', netSales: 5000000, transactions: 20, itemsSold: 40 },
  b: { dateFrom: '', dateTo: '', netSales: 4000000, transactions: 25, itemsSold: 30 },
  outlets: [
    { outletId: OUTLET_A, outletName: 'MV Outlet Satu', netSalesA: 3500000, netSalesB: 4000000, transactionsA: 14, transactionsB: 25 },
    { outletId: OUTLET_B, outletName: 'MV Outlet Dua', netSalesA: 1500000, netSalesB: -100000, transactionsA: 6, transactionsB: 0 },
  ],
  products: [
    { productId: 'p1', productName: 'Mandalika Oud', quantityA: 20, quantityB: 10, revenueA: 3000000, revenueB: 1500000 },
    { productId: 'p2', productName: 'Mandalika Rose', quantityA: 12, quantityB: 15, revenueA: 1500000, revenueB: 2000000 },
    { productId: 'p3', productName: 'Flamboyan Citrus', quantityA: 8, quantityB: 5, revenueA: 500000, revenueB: 500000 },
  ],
}
const PEAK_REPORT = {
  cells: [{ weekday: 1, hourSlot: 10, transactions: 8, netSales: 800000 }, { weekday: 5, hourSlot: 19, transactions: 16, netSales: 2400000 }],
  weekdayDays: [4, 4, 4, 4, 4, 4, 4],
  transactions: 24,
  netSales: 3200000,
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate() // m is 1-based
const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`

function shiftMonths(day: string, months: number): { y: number; m: number; d: number } {
  const idx = +day.slice(0, 4) * 12 + (+day.slice(5, 7) - 1) + months
  const y = Math.floor(idx / 12)
  const m = (idx % 12) + 1
  return { y, m, d: Math.min(+day.slice(8, 10), daysInMonth(y, m)) }
}

function expectedB(a: { from: string; to: string }, months: number): { from: string; to: string } {
  const f = shiftMonths(a.from, months)
  const t = shiftMonths(a.to, months)
  const wholeMonths = a.from.endsWith('-01') && +a.to.slice(8, 10) === daysInMonth(+a.to.slice(0, 4), +a.to.slice(5, 7))
  return { from: fmt(f.y, f.m, f.d), to: fmt(t.y, t.m, wholeMonths ? daysInMonth(t.y, t.m) : t.d) }
}

async function waitForCall(calls: URLSearchParams[], seen: number): Promise<URLSearchParams> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (calls.length > seen) return calls[calls.length - 1]
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('no new period-compare request after the Periode B change')
}

export const periodCompareFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const compareCalls: URLSearchParams[] = []

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET_A, name: 'MV Outlet Satu', isActive: true, timezone: 'Asia/Jakarta' }, { id: OUTLET_B, name: 'MV Outlet Dua', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/reports/period-compare')) {
      compareCalls.push(url.searchParams)
      const q = url.searchParams
      return route.fulfill({
        json: { data: { ...REPORT, a: { ...REPORT.a, dateFrom: q.get('aFrom'), dateTo: q.get('aTo') }, b: { ...REPORT.b, dateFrom: q.get('bFrom'), dateTo: q.get('bTo') } } },
      })
    }
    if (path.endsWith('/reports/peak-hours')) return route.fulfill({ json: { data: PEAK_REPORT } })
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)
  await openTab(page, 'reports', 'compare')

  // The hub uses the browser-local calendar day; read it from the page so the scenario cannot disagree with it.
  const today = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  const aRange = { from: `${today.slice(0, 7)}-01`, to: today }

  // Default request: A = 1st of this month..today, B = the same days last month, no outlet filter.
  await page.getByTestId('compare-kpi-netSales').waitFor()
  const first = compareCalls[0]
  check(!!first, 'no period-compare request on open')
  const lastMonth = expectedB(aRange, -1)
  check(first.get('aFrom') === aRange.from && first.get('aTo') === aRange.to, `A range ${first.get('aFrom')}..${first.get('aTo')} expected ${aRange.from}..${aRange.to}`)
  check(first.get('bFrom') === lastMonth.from && first.get('bTo') === lastMonth.to, `B range ${first.get('bFrom')}..${first.get('bTo')} expected ${lastMonth.from}..${lastMonth.to}`)
  check(!first.get('outletId'), 'no outlet filter by default')
  results.push({ step: 'default-ranges', query: first.toString() })

  // Tiles: A and B values, green up on Penjualan bersih, red down on Transaksi.
  const sales = page.getByTestId('compare-kpi-netSales')
  await expect(sales).toContainText('5.000.000')
  await expect(sales).toContainText('4.000.000')
  check(await sales.locator('.text-success').count() === 1 && await sales.locator('.text-danger').count() === 0, 'Penjualan bersih (A > B) is not green')
  const trx = page.getByTestId('compare-kpi-transactions')
  await expect(trx).toContainText('20')
  await expect(trx).toContainText('25')
  check(await trx.locator('.text-danger').count() === 1 && await trx.locator('.text-success').count() === 0, 'Transaksi (A < B) is not red')
  results.push({ step: 'tiles' })

  // Semua Outlet shows Per outlet; the refund-only outlet (negative B) reads up.
  const outletTable = page.getByRole('table', { name: 'Per outlet' })
  await outletTable.waitFor()
  await expect(outletTable.getByRole('row', { name: /MV Outlet Dua/ }).locator('.text-success')).toHaveCount(1)
  check(await outletTable.getByRole('row').count() === REPORT.outlets.length + 1, 'Per outlet row count')
  results.push({ step: 'per-outlet' })

  // Cari produk narrows the product rows.
  const productTable = page.getByRole('table', { name: 'Per produk' })
  check(await productTable.getByRole('row').count() === REPORT.products.length + 1, 'product rows before search')
  await page.getByLabel('Cari produk', { exact: true }).fill('oud')
  await expect(productTable.getByRole('row')).toHaveCount(2)
  await productTable.getByRole('cell', { name: 'Mandalika Oud', exact: true }).waitFor()
  results.push({ step: 'search', rows: 1 })

  // Periode B "Tahun lalu" changes bFrom/bTo in the next request, and the Dari B / Sampai B inputs follow.
  const before = compareCalls.length
  await page.getByLabel('Periode B', { exact: true }).selectOption('tahun-lalu')
  const yearAgo = await waitForCall(compareCalls, before)
  const lastYear = expectedB(aRange, -12)
  check(yearAgo.get('bFrom') === lastYear.from && yearAgo.get('bTo') === lastYear.to, `Tahun lalu sent ${yearAgo.get('bFrom')}..${yearAgo.get('bTo')} expected ${lastYear.from}..${lastYear.to}`)
  check(yearAgo.get('aFrom') === aRange.from && yearAgo.get('aTo') === aRange.to, 'A changed with Periode B')
  await expect(page.getByLabel('Dari B', { exact: true })).toHaveValue(lastYear.from)
  await expect(page.getByLabel('Sampai B', { exact: true })).toHaveValue(lastYear.to)
  // Cari produk survives the range change: the box still holds the search and the new response is narrowed too.
  await expect(page.getByLabel('Cari produk', { exact: true })).toHaveValue('oud')
  await expect(productTable.getByRole('row')).toHaveCount(2)
  results.push({ step: 'tahun-lalu', query: yearAgo.toString() })

  await page.setViewportSize(SHOT_VIEWPORTS['bo-desktop'])
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'bandingkan-periode', ['bo-desktop'])

  // Unduh CSV in the Per produk card follows the search, and its header row is the export column order.
  const productHeader = page.getByRole('heading', { name: 'Per produk', exact: true }).locator('..')
  const waiting = page.waitForEvent('download')
  await productHeader.getByRole('button', { name: 'Unduh CSV', exact: true }).click()
  const download = await waiting
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream()) as AsyncIterable<Buffer>) chunks.push(chunk)
  const saved = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '')
  const lines = saved.split(/\r?\n/)
  check(/^bandingkan-periode-produk_semua-outlet_a-.+_b-.+_oud_\d{4}-\d{2}-\d{2}\.csv$/.test(download.suggestedFilename()), `file name ${download.suggestedFilename()}`)
  check(lines[0] === EXPORT_HEADER, `csv header ${lines[0]}`)
  check(lines.filter(Boolean).length === 2, `csv rows ${lines.filter(Boolean).length}`)
  results.push({ step: 'csv', file: download.suggestedFilename() })

  // Jam Ramai at the same width, for the design-fidelity comparison.
  await openReport(page, 'peak')
  await page.getByRole('table', { name: 'Jam ramai: hari dan jam' }).waitFor()
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'jam-ramai-for-compare', ['bo-desktop'])
  results.push({ step: 'jam-ramai-shot' })
  return results
}
