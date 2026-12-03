// Laporan > Jam Ramai: the request carries the 4-week default range, the heatmap shows the Senin row and the
// slot 24 footnote, Ukuran "Penjualan bersih" changes a cell and survives a Periode change, and Unduh CSV saves
// a file whose header row is the export column order. Also captures Performa Sales at the same width for the
// design-fidelity side by side (synthetic API, no real backend).
import { expect } from '@playwright/test'
import type { ScenarioPage } from './fixture'
import { openBackoffice, openTab } from './fixture'
import { SHOT_VIEWPORTS, captureShot } from './shots'

const OUTLET = '00000000-0000-4000-8f6d-0000000000a1'
const EXPORT_HEADER = 'Hari,Jam,Transaksi,Penjualan bersih,Rata-rata keranjang,Rata-rata transaksi per hari,Rata-rata penjualan per hari'
const DAY_MS = 86_400_000
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }

// 28-day period: every weekday occurs 4 times. Cell (Senin 10) = 8 trx / Rp 800.000; (Jumat 24) is past midnight.
const REPORT = {
  cells: [
    { weekday: 1, hourSlot: 10, transactions: 8, netSales: 800000 },
    { weekday: 1, hourSlot: 14, transactions: 4, netSales: 300000 },
    { weekday: 3, hourSlot: 12, transactions: 12, netSales: 1500000 },
    { weekday: 5, hourSlot: 19, transactions: 16, netSales: 2400000 },
    { weekday: 5, hourSlot: 24, transactions: 4, netSales: 450000 },
    { weekday: 6, hourSlot: 15, transactions: 20, netSales: 3100000 },
  ],
  weekdayDays: [4, 4, 4, 4, 4, 4, 4],
  transactions: 64,
  netSales: 8550000,
}
const SALES_PERFORMANCE = {
  data: [{
    salesmanId: 'u1', salesmanName: 'Rina', transactions: 10, revenue: 1500000, receiptsSent: 8, ratingsReceived: 4,
    responseRate: 0.5, avgStars: 4.25, starCounts: [0, 0, 1, 1, 2], flaggedCount: 1,
    latestComments: [{ stars: 5, comment: 'Ramah sekali', createdAt: '2026-11-20T03:00:00Z' }],
  }, {
    salesmanName: '', transactions: 3, revenue: 300000, receiptsSent: 0, ratingsReceived: 0,
    responseRate: 0, starCounts: [0, 0, 0, 0, 0], flaggedCount: 0, latestComments: [],
  }],
  totals: { transactions: 13, revenue: 1800000, receiptsSent: 8, ratingsReceived: 4, responseRate: 0.5, avgStars: 4.25, starCounts: [0, 0, 1, 1, 2], flaggedCount: 1 },
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)

async function waitForCall(calls: URLSearchParams[], seen: number): Promise<URLSearchParams> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (calls.length > seen) return calls[calls.length - 1]
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('no new peak-hours request after the Periode change')
}

export const peakHoursFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const peakCalls: URLSearchParams[] = []

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/reports/peak-hours')) {
      peakCalls.push(url.searchParams)
      return route.fulfill({ json: { data: REPORT } })
    }
    if (path.endsWith('/reports/sales-performance')) return route.fulfill({ json: SALES_PERFORMANCE })
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)
  await openTab(page, 'reports', 'peak')

  // Default range: 4 weeks ending today, no outlet.
  const grid = page.getByRole('table', { name: 'Jam ramai: hari dan jam' })
  await grid.waitFor()
  const first = peakCalls[0]
  check(!!first && !!first.get('dateFrom') && !!first.get('dateTo'), `first query ${first?.toString()}`)
  check(daysBetween(first.get('dateFrom')!, first.get('dateTo')!) === 27, `default range ${first.get('dateFrom')}..${first.get('dateTo')} is not 28 days`)
  check(!first.get('outletId'), 'no outlet filter by default')
  await grid.getByRole('rowheader', { name: 'Senin', exact: true }).waitFor()
  await page.getByText('24 = lewat tengah malam, masih shift hari itu', { exact: true }).waitFor()
  check(await grid.getByRole('columnheader', { name: '24', exact: true }).count() === 1, 'slot 24 column header')
  results.push({ step: 'default-range-and-grid', query: first.toString() })

  // Ukuran changes a cell; the same pick survives a Periode change.
  const senin10 = grid.getByRole('cell', { name: /^Senin 10:00,/ })
  const before = (await senin10.innerText()).trim()
  await page.getByRole('tab', { name: 'Penjualan bersih', exact: true }).click()
  const after = (await senin10.innerText()).trim()
  check(before !== after && before.length > 0 && after.length > 0, `cell text did not change: ${before} -> ${after}`)
  const ukuranTab = page.getByRole('tab', { name: 'Penjualan bersih', exact: true })
  const selected = () => ukuranTab.getAttribute('aria-selected')

  // Editing only Sampai on the default range keeps Dari (both sides go into the URL), and Ukuran survives it.
  const sampaiCalls = peakCalls.length
  const newTo = new Date(Date.parse(first.get('dateTo')!) - 3 * DAY_MS).toISOString().slice(0, 10)
  await page.getByLabel('Sampai', { exact: true }).fill(newTo)
  const sampaiOnly = await waitForCall(peakCalls, sampaiCalls)
  check(sampaiOnly.get('dateFrom') === first.get('dateFrom') && sampaiOnly.get('dateTo') === newTo, `Sampai-only edit sent ${sampaiOnly.toString()}`)
  await expect.poll(selected).toBe('true')

  // The Periode preset lives in the hub's date card (left of Dari/Sampai).
  const callsBefore = peakCalls.length
  await page.getByLabel('Periode', { exact: true }).selectOption('7-hari')
  const sevenDay = await waitForCall(peakCalls, callsBefore)
  check(daysBetween(sevenDay.get('dateFrom')!, sevenDay.get('dateTo')!) === 6, `7-hari range ${sevenDay.toString()}`)
  await grid.waitFor()
  // Poll, then re-check after a pause, so a late reset of Ukuran cannot slip through.
  await expect.poll(selected).toBe('true')
  await expect.poll(async () => (await grid.getByRole('cell', { name: /^Senin 10:00,/ }).innerText()).trim()).toBe(after)
  await page.waitForTimeout(500)
  check(await selected() === 'true', 'Ukuran reset after a Periode change')
  results.push({ step: 'ukuran', before, after, sevenDay: sevenDay.toString() })

  if (process.env.A34C_RUN_DIR) await captureShot(page, 'jam-ramai', ['bo-desktop'])

  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh CSV', exact: true }).click()
  const download = await waiting
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream()) as AsyncIterable<Buffer>) chunks.push(chunk)
  const saved = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '')
  const lines = saved.split(/\r?\n/)
  check(download.suggestedFilename().startsWith('jam-ramai'), `file name ${download.suggestedFilename()}`)
  check(lines[0] === EXPORT_HEADER, `csv header ${lines[0]}`)
  check(lines.filter(Boolean).length === REPORT.cells.length + 1, `csv rows ${lines.length}`)
  results.push({ step: 'csv', file: download.suggestedFilename() })

  // Performa Sales at the same width, for the design-fidelity comparison.
  await page.setViewportSize(SHOT_VIEWPORTS['bo-desktop'])
  await page.locator('[data-tab-key="sales"]').click()
  await page.getByText('Rina', { exact: true }).waitFor()
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'performa-sales', ['bo-desktop'])
  results.push({ step: 'performa-sales-shot' })
  return results
}
