// Manager covers two outlets. A shared person's other assignment must stay hidden and untouched.
import { expect, openBackoffice, deepLink, type ScenarioPage } from './fixture'

export async function salesStaffFlow(page: ScenarioPage) {
  const id = (n: number) => '00000000-0000-4000-8f6b-' + String(n).padStart(12, '0')
  const outlets = ['Outlet A', 'Outlet B', 'Outlet C'].map((name, i) => ({ id: id(i + 1), name, isActive: true }))
  const shared = { id: id(7), name: 'Budi', user: { id: id(8), displayName: 'Budi S' }, outletIds: [id(1)], hiddenOutletCount: 1, active: true, canEditDetails: false }
  const writes: Array<{ key: string; body: unknown; path: string }> = []
  let released = false
  let created = false
  let links = 0
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.split('/api/v1')[1]
    const data = (value: unknown) => route.fulfill({ json: { data: value } })
    if (path.includes('/auth/')) return data({ access: 'SYNTHETIC', refresh: 'SYNTHETIC', user: {
      id: id(4), role: 'manager', displayName: 'SPV', permissions: ['manage_sales_staff'], outletId: id(1), outletIds: [id(1), id(2)],
    } })
    if (path === '/outlets') return data(outlets)
    if (path === '/sales-staff/linkable-users') {
      links++
      return data([{ id: id(5), displayName: 'Dewi' }])
    }
    if (!path.startsWith('/sales-staff')) return data([])
    const person = { ...shared, name: 'Dewi', id: id(9), outletIds: [id(2)], hiddenOutletCount: 0, canEditDetails: true, user: { id: id(5), displayName: 'Dewi' } }
    if (req.method() === 'GET') return data([...(released ? [] : [shared]), ...(created ? [person] : [])])
    writes.push({ key: req.headers()['idempotency-key'], body: req.postDataJSON(), path })
    if (req.method() === 'POST') {
      if (writes.length === 1) return route.fulfill({ status: 503, json: { error: 'Coba lagi' } })
      created = true
      return data(person)
    }
    released = true
    return data({ ...shared, outletIds: [] })
  })
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  await openBackoffice(page)
  await deepLink(page, '#/tim-sales')
  await btn('Atur outlet Budi').click()
  await expect(dialog.getByRole('switch')).toBeDisabled()
  await expect(dialog.getByLabel('Tautkan ke akun')).toBeDisabled()
  await expect(dialog.getByLabel('Outlet C')).toHaveCount(0)
  expect(links).toBe(0)
  await btn('Lepas dari outlet saya').click()
  await btn('Kembali').click()
  expect(writes).toHaveLength(0)
  await btn('Batal').click()
  await btn('Tambah sales').click()
  await btn('Simpan').click()
  await expect(dialog.getByText('Nama wajib diisi')).toBeVisible()
  await dialog.getByLabel('Tautkan ke akun').selectOption(id(5))
  await expect(dialog.getByRole('textbox', { name: 'Nama' })).toHaveValue('Dewi')
  await dialog.getByLabel('Outlet B').check()
  await dialog.getByLabel('Cari outlet').fill('Outlet A')
  await expect(dialog.getByText('1 dari 2 dipilih')).toBeVisible()
  await btn('Batal').click()
  await btn('Lanjut edit').click()
  await btn('Simpan').click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await btn('Simpan').click()
  await expect(btn('Ubah Dewi')).toBeVisible()
  expect(writes).toHaveLength(2)
  expect(writes[0].key).toBeTruthy()
  expect(writes[0]).toEqual(writes[1])
  expect(writes[0].body).toEqual({ name: 'Dewi', active: true, outletIds: [id(2)], userId: id(5) })
  await btn('Atur outlet Budi').click()
  await btn('Lepas dari outlet saya').click()
  await btn('Lepas penugasan').click()
  await expect(page.getByText('Sales dilepas dari outlet Anda.')).toBeVisible()
  expect(writes).toHaveLength(3)
  expect(writes[2].path).toBe('/sales-staff/' + id(7))
  expect(writes[2].body).toEqual({ name: 'Budi', active: false, outletIds: [], userId: id(8) })
  await page.setViewportSize({ width: 390, height: 844 })
  await btn('Filter (0)').click()
  await dialog.getByLabel('Outlet', { exact: true }).selectOption(id(2))
  await dialog.getByLabel('Status', { exact: true }).selectOption('all')
  await dialog.getByLabel('Cari sales').fill('Dewi')
  const request = page.waitForRequest(r => r.url().includes('/sales-staff?') && new URL(r.url()).searchParams.get('q') === 'Dewi')
  await btn('Terapkan').click()
  const params = new URL((await request).url()).searchParams
  expect(params.get('outletId')).toBe(id(2))
  expect(params.has('active')).toBe(false)
  return { writes: writes.length, linked: created, released }
}
