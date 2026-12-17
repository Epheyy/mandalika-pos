// The same PB goes from an outlet draft to the warehouse. All responses and writes are local.
import { expect, navItem, openBackoffice, deepLink, type ScenarioPage } from './fixture'

const id = (n: number) => '00000000-0000-4000-8f6b-' + String(n).padStart(12, '0')
const outlet = id(1)
const warehouse = id(2)
const at = '2026-12-15T02:00:00Z'
const products = [{ id: id(3), name: 'Mawar', isActive: true, variants: [{ size: '30ml', sku: 'MW-30' }, { size: '50ml', sku: 'MW-50' }] }]
const doc = {
  id: id(4), number: 'PB-2026-00014', status: 'draft', outletId: outlet, outletName: 'Outlet A',
  requestedBy: id(5), requestedByName: 'Staf outlet', createdAt: at, updatedAt: at, events: [],
  items: [{ id: id(6), productName: 'Mawar', productId: id(3), variantSize: '30ml', sku: 'MW-30', requestedQty: 8 }],
}

export async function requisitionFlow(page: ScenarioPage) {
  let manager = false
  let failApproval = true
  const writes: Array<{ path: string; key?: string; body: unknown }> = []
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.split('/api/v1')[1]
    const data = (value: unknown) => route.fulfill({ json: { data: value } })
    const list = (rows: unknown[]) => route.fulfill({ json: { data: rows, meta: { total: rows.length, page: 1, limit: Number(url.searchParams.get('limit') || 25) } } })
    if (path.includes('/auth/')) return data({ access: 'SYNTHETIC', refresh: 'SYNTHETIC', user: {
      id: manager ? id(7) : id(5), role: 'manager', displayName: manager ? 'Staf gudang' : 'Staf outlet',
      permissions: [manager ? 'manage_inventory' : 'request_stock'], outletId: outlet, outletIds: [outlet],
    } })
    if (path === '/outlets') return data([{ id: outlet, name: 'Outlet A', isActive: true }])
    if (path === '/products') return list(products)
    if (path === '/warehouses') return data([{ id: warehouse, name: 'Gudang A', isActive: true }])
    if (!path.startsWith('/requisitions')) return list([])
    if (request.method() === 'GET') {
      if (path !== '/requisitions') return data(doc)
      const status = url.searchParams.get('status')
      return list(!status || status === doc.status ? [doc] : [])
    }
    const body = request.postData() ? request.postDataJSON() : undefined
    writes.push({ path, key: request.headers()['idempotency-key'], body })
    if (path.endsWith('/submit')) Object.assign(doc, { status: 'submitted', submittedBy: id(5), submittedAt: at })
    if (path.endsWith('/approve')) {
      if (failApproval) {
        failApproval = false
        return route.fulfill({ status: 503, json: { error: 'Coba kembali' } })
      }
      Object.assign(doc, { status: 'approved', warehouseId: warehouse, warehouseName: 'Gudang A' })
      Object.assign(doc.items[0], { approvedQty: body.items[0].approvedQty })
    }
    if (path.endsWith('/fulfil')) {
      Object.assign(doc, { status: 'fulfilled', transfer: { id: id(8), transferNo: 'TRF-14', status: 'draft' } })
      Object.assign(doc.items[0], { transferQty: 3 })
      return data({ transferId: id(8), transferNo: 'TRF-14' })
    }
    if (path.endsWith('/reject')) doc.status = 'rejected'
    return data(doc)
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const confirm = (name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
  await openBackoffice(page)
  await navItem(page, 'requisitions').click()
  await button('Permintaan baru').click()
  await page.getByLabel('Cari produk atau SKU').fill('MW-30')
  const picker = page.getByLabel('Produk dan ukuran')
  await picker.selectOption(id(3) + '|30ml')
  await expect(picker.locator('option')).toHaveCount(2)
  await button('Tambah').click()
  await page.getByLabel('Jumlah diminta Mawar 30ml').fill('8')
  await button('Kembali').click()
  await confirm('Lanjut edit')
  await button('Simpan draf').click()
  await button('Ajukan').click()
  await confirm('Ajukan permintaan')
  await expect(page.getByText('Permintaan diajukan.', { exact: true })).toBeVisible()
  expect(writes[0].body).toEqual({ items: [{ productId: id(3), variantSize: '30ml', requestedQty: 8 }] })
  expect(writes[1].path).toBe('/requisitions/' + doc.id + '/submit')
  await expect(button('Setujui')).toHaveCount(0)

  manager = true
  await page.setViewportSize({ width: 390, height: 844 })
  await deepLink(page, '#/permintaan-barang/baru')
  await expect(button('Permintaan baru')).toHaveCount(0)
  await expect(button('Simpan draf')).toHaveCount(0)
  await deepLink(page, '#/permintaan-barang')
  await button('Filter (0)').click()
  await page.getByRole('dialog').getByLabel('Status').selectOption('submitted')
  await button('Terapkan').click()
  await expect(page).toHaveURL(/status=submitted/)
  await button(doc.number).click()
  await page.getByLabel('Gudang sumber').selectOption(warehouse)
  const approved = page.getByLabel('Jumlah disetujui Mawar 30ml')
  await approved.fill('')
  await button('Setujui').click()
  await expect(approved).toHaveAttribute('aria-invalid', 'true')
  await approved.fill('0')
  await button('Setujui').click()
  await expect(page.getByText(/Semua jumlah 0/)).toBeVisible()
  await approved.fill('4')
  await button('Setujui').click()
  await expect(page.getByRole('alertdialog')).toContainText('4 unit disiapkan dari Gudang A')
  await confirm('Batal')
  expect(writes).toHaveLength(2)
  await button('Setujui').click()
  await confirm('Setujui permintaan')
  await expect(page.getByRole('alert')).toContainText('Coba kembali')
  await expect(approved).toHaveValue('4')
  await button('Setujui').click()
  await confirm('Setujui permintaan')
  await button('Buat transfer').click()
  await confirm('Buat transfer')
  await expect(button('Buka transfer')).toBeVisible()
  await expect(page.getByText('Berbeda dari persetujuan')).toBeVisible()
  expect(writes).toHaveLength(5)
  expect(writes[2]).toEqual(writes[3])
  expect(writes[2].body).toEqual({ warehouseId: warehouse, items: [{ itemId: id(6), approvedQty: 4 }] })
  expect(writes.every(w => w.key)).toBe(true)
  await button('Kembali').click()
  await expect(page).toHaveURL(/status=submitted/)
  await expect(page.getByText('Tidak ada permintaan dengan status ini')).toBeVisible()

  Object.assign(doc, { status: 'submitted', transfer: undefined, warehouseName: undefined, warehouseId: undefined })
  Object.assign(doc.items[0], { approvedQty: undefined, transferQty: undefined })
  await deepLink(page, '#/permintaan-barang/' + doc.id)
  await button('Tolak').click()
  await expect(page.getByText('Isi alasan penolakan.')).toBeVisible()
  await page.getByLabel('Catatan gudang').fill('Periksa jumlah')
  await button('Tolak').click()
  await confirm('Kembali')
  expect(writes).toHaveLength(5)
  await button('Tolak').click()
  await confirm('Tolak permintaan')
  await expect(page.getByText('Permintaan ditolak.', { exact: true })).toBeVisible()
  expect(writes[5].body).toEqual({ note: 'Periksa jumlah' })
  return { writes: writes.length, operations: new Set(writes.map(w => w.key)).size }
}
