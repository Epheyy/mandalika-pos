import { openBackoffice, openTab, type ScenarioPage } from './fixture'
import { hubRoutes } from './backoffice-refund-scenarios'

const voiderId = '00000000-0000-4000-8000-000000000001'
const current = {
  orderId: 'sale-a', orderNumber: 'VOID-A', kind: 'void', state: 'replaced', businessDate: '2026-01-02',
  outletName: 'MV Outlet', soldByName: 'Kasir Satu', voidedByName: 'Admin Dua', voidedAt: '2026-01-03T01:00:00Z',
  afterClose: true, source: 'backoffice', reasonCode: 'salah_barang', originalTotal: 150000, countedLines: 1,
  originalTenders: [{ method: 'cash', amount: 100000 }, { method: 'qris', amount: 50000 }],
  replacementOrderNumber: 'REPL-A', replacementTotal: 150000, replacementStanding: true,
  replacementTenders: [{ method: 'cash', amount: 150000 }], correctionAmount: -10000,
}
const old = {
  orderId: 'legacy', orderNumber: 'VOID-B', kind: 'legacy_import', state: 'legacy', businessDate: '2026-01-02',
  outletName: 'MV Outlet', soldByName: 'Kasir Satu', afterClose: false, originalTotal: 200000, originalTenders: [], countedLines: 0,
}

export async function voidReportFlow(page: ScenarioPage) {
  const calls: URLSearchParams[] = []
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async route => {
    const { pathname, searchParams: q } = new URL(route.request().url())
    if (await hubRoutes(route, pathname)) return
    if (pathname.endsWith('/users')) {
      return route.fulfill({ json: { data: [{ id: voiderId, displayName: 'Admin Dua' }] } })
    }
    if (pathname.endsWith('/void-report')) {
      calls.push(q)
      const data = q.has('cashierId') || q.has('afterClose') || q.has('reasonCode') ? [current] : [current, old]
      return route.fulfill({ json: {
        data, meta: { total: data.length, page: 1, limit: Number(q.get('limit')) },
        totals: { voids: 1, originalTotal: 150000, replacementTotal: 150000, correctionTotal: -10000 },
        byReason: [{ reasonCode: 'salah_barang', voids: 1, originalTotal: 150000 }],
      } })
    }
    await route.fulfill({ json: { data: [] } })
  })
  await openBackoffice(page)
  await openTab(page, 'reports', 'voids')
  const sale = page.getByRole('button', { name: /VOID-A/ })
  const legacy = page.getByRole('button', { name: /VOID-B/ })
  await legacy.waitFor()
  await page.getByText(/1 transaksi impor lama/).waitFor()
  await sale.click()
  const detail = page.getByRole('dialog', { name: 'Detail pembatalan' })
  await detail.getByText('REPL-A').waitFor()
  const text = await detail.innerText()
  if (!/Kasir Satu/.test(text) || !/Admin Dua/.test(text) || !/100\.000/.test(text) || !/50\.000/.test(text) || !/-Rp\s*10\.000/.test(text)) {
    throw new Error('Missing original payment, user or correction details')
  }
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })
  if (!await sale.evaluate(el => document.activeElement === el)) throw new Error('Receipt focus was lost')
  await page.getByLabel('Dibatalkan oleh', { exact: true }).selectOption(voiderId)
  await legacy.waitFor({ state: 'detached' })
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('Expected a fixed viewport')
  await page.setViewportSize({ width: 390, height: 844 })
  const filter = page.getByRole('button', { name: 'Filter (2)' })
  await filter.click()
  await page.getByLabel('Alasan', { exact: true }).selectOption('salah_barang')
  await page.getByRole('checkbox', { name: 'Setelah shift ditutup' }).check()
  if (page.url().includes('tutup=')) throw new Error('Unapplied draft changed URL')
  await page.getByRole('button', { name: 'Terapkan' }).click()
  await page.getByRole('button', { name: 'Filter (4)' }).waitFor()
  await sale.waitFor()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh CSV pembatalan' }).click()
  const file = await download
  const chunks: Buffer[] = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  const lines = Buffer.concat(chunks).toString('utf8').trim().split('\r\n')
  if (lines.length !== 2 || !lines[1].includes('VOID-A') || !lines[1].includes('REPL-A')) throw new Error('CSV scope mismatch')
  for (const limit of ['50', '200']) {
    if (!calls.some(q => q.get('limit') === limit && q.get('cashierId') === voiderId &&
      q.get('afterClose') === 'true' && q.get('reasonCode') === 'salah_barang')) throw new Error('Filters missing for limit ' + limit)
  }
  await page.setViewportSize(viewport)
  return { file: file.suggestedFilename(), rows: lines.length - 1 }
}
