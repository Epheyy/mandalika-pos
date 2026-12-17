// Head office resolves a parked tablet item (synthetic API, no real backend).
import type { ScenarioPage } from './fixture'
import { expect, openBackoffice, navItem } from './fixture'
import { BO_SHOT_VIEWPORTS, captureShot } from './shots'

const KEY = 'devA:00000000-0000-4000-8c00-0000000000a1'

export const reviewResolveFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
  const now = new Date().toISOString()
  const user = { id: 'synthetic-admin', displayName: 'RV Admin', role: 'admin', outletId: null, permissions: [] }
  const item = {
    idempotencyKey: KEY, outletId: 'outlet-a', outletName: 'RV Outlet', capturedOutletId: 'outlet-a', capturedOutletName: 'RV Outlet',
    type: 'refund', reviewCode: 'forbidden', reviewReason: 'tidak berwenang', lastError: null, ownerUserId: null, ownerName: 'Kasir RV',
    payload: { orderNumber: 'BSD-G0007', total: 225000, paymentMethod: 'cash', reason: 'rusak' },
    clientCreatedAt: now, firstReportedAt: now, lastReportedAt: now, reportedByName: 'Kasir RV',
    resolvedAt: null, resolvedByName: null, resolutionNote: null, appliedOnServer: false,
  }
  const state = { attempts: 0, resolved: false, resolveBody: null as unknown, resolvePath: '' }
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const path = req.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: 'outlet-a', name: 'RV Outlet', isActive: true }] } })
    if (path.endsWith('/resolve') && req.method() === 'POST') {
      state.attempts++
      if (state.attempts === 1) return route.fulfill({ status: 503, json: { error: 'Server belum tersedia' } })
      state.resolved = true
      state.resolvePath = path
      state.resolveBody = req.postDataJSON()
      return route.fulfill({ json: { data: { idempotencyKey: KEY, resolvedAt: now, resolvedByName: 'RV Admin', note: 'refund manual' } } })
    }
    if (path.endsWith('/sync-review-items')) {
      const query = new URL(req.url()).searchParams
      const done = query.get('status') === 'resolved'
      const rows = done && state.resolved
        ? [{ ...item, resolvedAt: now, resolvedByName: 'RV Admin', resolutionNote: 'refund manual' }]
        : !done && !state.resolved && (!query.has('reviewCode') || query.get('reviewCode') === item.reviewCode) ? [item] : []
      return route.fulfill({ json: { data: rows, meta: { total: rows.length, page: 1, limit: 25 }, openCount: state.resolved ? 0 : 1 } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)

  const navButton = navItem(page, 'syncReview')
  await navButton.waitFor()
  await page.getByLabel('1 item terbuka').waitFor()
  results.push({ step: 'badge', openCount: 1 })

  await navButton.click()
  await page.getByRole('tab', { name: 'Terbuka (1)' }).waitFor()
  const row = page.getByRole('button', { name: /Refund.*BSD-G0007/ })
  const dialog = page.getByRole('dialog')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(page.getByRole('row', { name: /Refund/ })).toContainText('Ditolak: tidak berwenang / PIN salah')
  results.push({ step: 'list', row: 'Refund · forbidden' })
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'b4b-sinkron', BO_SHOT_VIEWPORTS)

  await page.setViewportSize({ width: 390, height: 844 })
  await button('Filter (0)').click()
  await dialog.getByLabel('Alasan').selectOption('conflict')
  await page.keyboard.press('Escape')
  await expect(row).toBeVisible()
  await button('Filter (0)').click()
  await expect(dialog.getByLabel('Alasan')).toHaveValue('')
  await dialog.getByLabel('Alasan').selectOption('conflict')
  await button('Terapkan').click()
  await expect(page.getByText('Tidak ada item yang cocok dengan filter')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Terbuka (1)' })).toBeVisible()
  await page.getByRole('tab', { name: 'Selesai' }).click()
  await expect(page).toHaveURL(/selesai.*alasan=conflict/)
  await page.getByRole('tab', { name: 'Terbuka (1)' }).click()
  await button('Atur ulang filter').click()
  await row.click()
  // exact: the raw JSON <pre> also contains the receipt number.
  await dialog.getByText('BSD-G0007', { exact: true }).waitFor()
  // Raw codes and the payload stay behind "Detail teknis" until asked for.
  check(!(await page.getByText(KEY, { exact: true }).isVisible()), 'the raw sync key is hidden by default')
  await page.getByRole('button', { name: 'Detail teknis' }).click()
  await page.getByText(KEY, { exact: true }).waitFor()
  await page.getByText('forbidden', { exact: true }).waitFor()
  results.push({ step: 'detail-teknis', key: KEY })
  const field = dialog.getByLabel('Catatan penyelesaian')
  await field.fill('   ')
  await expect(button('Tandai selesai')).toBeDisabled()
  await field.fill('a'.repeat(501))
  await expect(button('Tandai selesai')).toBeDisabled()
  await field.fill('  refund manual  ')
  await button('Batal').click()
  await button('Lanjut edit').click()
  await expect(field).toHaveValue('  refund manual  ')
  await button('Tandai selesai').click()
  await button('Periksa lagi').click()
  expect(state.attempts).toBe(0)
  await button('Tandai selesai').click()
  await button('Ya, selesaikan').click()
  await expect(page.getByRole('alertdialog').getByRole('alert')).toBeVisible()
  await button('Ya, selesaikan').click()
  await expect(dialog).toHaveCount(0)
  expect(state.attempts).toBe(2)
  await page.getByText('Tidak ada item terbuka').waitFor()
  check(JSON.stringify(state.resolveBody) === JSON.stringify({ note: 'refund manual' }), `resolve body ${JSON.stringify(state.resolveBody)}`)
  check(state.resolvePath.endsWith(`/sync-review-items/${encodeURIComponent(KEY)}/resolve`), `resolve path ${state.resolvePath}`)
  results.push({ step: 'resolve', body: state.resolveBody, path: state.resolvePath })

  await page.getByLabel('1 item terbuka').waitFor({ state: 'detached' })
  results.push({ step: 'badge-cleared', openCount: 0 })
  await page.getByRole('tab', { name: 'Selesai' }).click()
  await row.click()
  await expect(dialog.getByText('refund manual', { exact: true })).toBeVisible()
  await expect(button('Tandai selesai')).toHaveCount(0)
  return results
}
