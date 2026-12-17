// Laporan > Hadiah Promo: the Jenis filter offers Spin Wheel, choosing it sends promotionType=spin_wheel to the
// report, and a Spin Wheel grant row reads "Spin Wheel" in the Jenis column (synthetic API, no real backend).
import type { ScenarioPage } from './fixture'
import { openBackoffice, openTab } from './fixture'

const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const OUTLET = '00000000-0000-4000-8f70-0000000000a1'
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }

const SPIN_ROW = {
  orderId: '00000000-0000-4000-8f70-000000000b01', orderNumber: 'SYN-0001', promotionId: '00000000-0000-4000-8f70-000000000c01',
  promotionName: 'Spin Akhir Tahun', promotionType: 'spin_wheel', productId: '00000000-0000-4000-8f70-000000000d01',
  productName: 'Synthetic Tester', variantSize: 'M', quantity: 1, fullPrice: 20000, valueGivenAway: 20000, createdAt: '2026-12-04T03:00:00Z',
}
const BXGY_ROW = { ...SPIN_ROW, orderId: '00000000-0000-4000-8f70-000000000b02', orderNumber: 'SYN-0002', promotionName: 'Beli Satu', promotionType: 'buy_x_get_y' }

const reportOf = (rows: object[]) => ({
  summary: { totalValue: rows.length * 20000, totalItems: rows.length, totalOrders: rows.length, byPromotion: [], byProduct: [] },
  data: rows, meta: { total: rows.length, page: 1, limit: 50 },
})

export const spinWheelGrants = async (page: ScenarioPage) => {
  const results: object[] = []
  const grantCalls: URLSearchParams[] = []
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/promo-reward-grants')) {
      grantCalls.push(url.searchParams)
      const rows = url.searchParams.get('promotionType') === 'spin_wheel' ? [SPIN_ROW] : [SPIN_ROW, BXGY_ROW]
      return route.fulfill({ json: reportOf(rows) })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)
  await openTab(page, 'reports', 'grants')
  await page.getByRole('row', { name: /SYN-0002/ }).waitFor()
  check(!grantCalls[0]?.get('promotionType'), 'the unfiltered request carries no promotionType')
  results.push({ step: 'unfiltered', query: grantCalls[0]?.toString() })

  await page.getByRole('columnheader', { name: 'Jenis', exact: true }).waitFor()
  check((await page.getByLabel('Jenis', { exact: true }).locator('option', { hasText: 'Spin Wheel' }).count()) === 1, 'the Jenis filter offers Spin Wheel')
  await page.getByLabel('Jenis', { exact: true }).selectOption('spin_wheel')
  await page.getByRole('row', { name: /SYN-0002/ }).waitFor({ state: 'detached' })
  check(grantCalls.some((q) => q.get('promotionType') === 'spin_wheel'), 'the Spin Wheel filter sends promotionType=spin_wheel')
  const row = page.getByRole('row', { name: /SYN-0001/ })
  await row.getByText('Spin Wheel', { exact: true }).waitFor()
  const opener = row.getByRole('button', { name: /SYN-0001/ })
  await opener.click()
  const detail = page.getByRole('dialog', { name: 'Detail hadiah' })
  await detail.getByText('Synthetic Tester', { exact: true }).waitFor()
  const href = await detail.getByRole('link', { name: 'SYN-0001' }).getAttribute('href')
  check(href === '#/laporan/transaksi?q=SYN-0001', 'the receipt link searches for the selected order')
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })
  check(await opener.evaluate(el => document.activeElement === el), 'closing the drawer restores focus')
  results.push({ step: 'spin-filter', rows: await page.locator('tbody tr').count() })
  return results
}
