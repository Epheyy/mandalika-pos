// Slice 3 Retur ke Gudang: the list with its Retur masuk tab, a new Retur (reasons in the fixed order, one POST with a
// key), the Persetujuan Stok entry, the warehouse check-in (live sum check, note required, one keyed POST), the
// transfer detail lock for a Retur-linked transfer and the Stok Keluar hint (synthetic stateful API, no real backend).
import type { ScenarioPage } from './fixture'
import { deepLink, navItem, openBackoffice } from './fixture'

const OUTLET = '00000000-0000-4000-8f6c-0000000000a1'
const WAREHOUSE = '00000000-0000-4000-8f6c-0000000000b1'
const PRODUCT = '00000000-0000-4000-8f6c-0000000000c1'
const RETURN_ID = '00000000-0000-4000-8f6c-0000000000d1'
const NEW_ID = '00000000-0000-4000-8f6c-0000000000d2'
const LINE_ID = '00000000-0000-4000-8f6c-0000000000e1'
const TRANSFER_ID = '00000000-0000-4000-8f6c-0000000000f1'
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
const now = '2026-01-03T05:00:00Z'

type Status = 'sent' | 'checked_in'
interface Post { path: string; key: string | null; body: {
  warehouseId?: string; note?: string
  lines: Array<{ productId?: string; variantSize?: string; qty?: number; reasonCode?: string; lineId?: string; goodQty?: number; damagedQty?: number; missingQty?: number }>
} }

const sentReturn = (status: Status) => ({
  id: RETURN_ID, number: 'RT-2026-00001', status, outletId: OUTLET, outletName: 'MV Outlet', warehouseId: WAREHOUSE, warehouseName: 'Gudang Pusat',
  createdBy: 'u-outlet', createdByName: 'Kasir MV', createdAt: now, updatedAt: now, sentBy: 'u-outlet', sentAt: now, lineCount: 1, totalQty: 5,
  ...(status === 'checked_in' ? { checkedInAt: now, checkedInByName: 'MV Admin', checkInNote: 'Satu pecah, satu hilang' } : {}),
  lines: [{
    id: LINE_ID, position: 1, productId: PRODUCT, productName: 'Parfum A', variantSize: '30ml', qty: 5, reasonCode: 'damaged',
    ...(status === 'checked_in' ? { goodQty: 3, damagedQty: 1, missingQty: 1 } : {}),
  }],
  events: [],
})
const newDraft = () => ({
  id: NEW_ID, number: 'RT-2026-00002', status: 'draft', outletId: OUTLET, outletName: 'MV Outlet', warehouseId: WAREHOUSE, warehouseName: 'Gudang Pusat',
  createdBy: 'synthetic-admin', createdByName: 'MV Admin', createdAt: now, updatedAt: now, lineCount: 1, totalQty: 2,
  lines: [{ id: '00000000-0000-4000-8f6c-0000000000e2', position: 1, productId: PRODUCT, productName: 'Parfum A', variantSize: '30ml', qty: 2, reasonCode: 'damaged' }],
  events: [],
})
const transfer = {
  id: TRANSFER_ID, transferNo: 'TRF-RT-1', status: 'in_transit', source: { kind: 'outlet', id: OUTLET, name: 'MV Outlet' },
  dest: { kind: 'warehouse', id: WAREHOUSE, name: 'Gudang Pusat' }, createdAt: now,
  items: [{ productId: PRODUCT, productName: 'Parfum A', variantSize: '30ml', sentQty: 5 }],
  storeReturn: { id: RETURN_ID, number: 'RT-2026-00001', status: 'sent' },
}
const settings = {
  taxEnabled: true, taxRate: 11, roundingEnabled: false, roundingType: 'none', paymentMethods: [{ id: 'tunai', label: 'Tunai', isEnabled: true, isCash: true }],
  receipt: { headerText: 'Hai', footerText: 'Terima kasih' }, autoOpenShift: false, allowNegativeStock: true, recipesEnabled: false,
  inventoryApprovalRequired: false, splitTenderEnabled: true, documents: { brandName: 'Mandalika' },
}
const PRODUCTS = [{
  id: PRODUCT, name: 'Parfum A', brand: 'MV', categoryId: 'c1', isFeatured: false, isFavourite: false, isActive: true, createdAt: now,
  variants: [{ size: '30ml', price: 100000, stock: 9, sku: 'PA-30' }],
}]

async function mockApi(page: ScenarioPage) {
  const posts: Post[] = []
  const listCalls: URLSearchParams[] = []
  const approvalCalls: URLSearchParams[] = []
  let status: Status = 'sent'
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: settings } })
    if (path.endsWith('/warehouses')) return route.fulfill({ json: { data: [{ id: WAREHOUSE, name: 'Gudang Pusat', isActive: true, createdAt: now }] } })
    if (path.endsWith('/products')) return route.fulfill({ json: { data: PRODUCTS, meta: { total: 1, page: 1, limit: 200 } } })
    if (path.endsWith('/transfers/location-stock')) return route.fulfill({ json: { data: [{ productId: PRODUCT, productName: 'Parfum A', variantSize: '30ml', sku: 'PA-30', stock: 9 }] } })
    if (path.endsWith(`/transfers/${TRANSFER_ID}`)) return route.fulfill({ json: { data: transfer } })
    if (path.endsWith('/inventory/approvals')) {
      approvalCalls.push(url.searchParams)
      const row = { type: 'store_return', id: NEW_ID, number: 'RT-2026-00002', locationType: 'outlet', locationId: OUTLET, locationName: 'MV Outlet', requestedBy: 'u-outlet', requestedByName: 'Kasir MV', at: now, lines: 1, netDelta: 0 }
      return route.fulfill({ json: { data: [row], pendingCount: 1, meta: { total: 1, page: 1, limit: 25 } } })
    }
    if (path.endsWith('/inventory/store-returns') && method === 'GET') {
      listCalls.push(url.searchParams)
      return route.fulfill({ json: { data: [{ ...sentReturn(status), lines: undefined, events: undefined }], meta: { total: 1, page: 1, limit: 25 } } })
    }
    if (path.endsWith('/inventory/store-returns') && method === 'POST') {
      posts.push({ path, key: request.headers()['idempotency-key'] ?? null, body: JSON.parse(request.postData() ?? '{}') })
      return route.fulfill({ status: 201, json: { data: newDraft() } })
    }
    if (path.endsWith(`/inventory/store-returns/${NEW_ID}`)) return route.fulfill({ json: { data: newDraft() } })
    if (path.endsWith(`/inventory/store-returns/${RETURN_ID}/check-in`) && method === 'POST') {
      posts.push({ path, key: request.headers()['idempotency-key'] ?? null, body: JSON.parse(request.postData() ?? '{}') })
      status = 'checked_in'
      return route.fulfill({ json: { data: sentReturn('checked_in') } })
    }
    if (path.endsWith(`/inventory/store-returns/${RETURN_ID}`)) return route.fulfill({ json: { data: sentReturn(status) } })
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  return { posts, listCalls, approvalCalls }
}

export const storeReturnFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const { posts, listCalls, approvalCalls } = await mockApi(page)
  await openBackoffice(page)
  await deepLink(page, '#/retur-gudang')
  await page.getByRole('heading', { name: 'Retur ke Gudang', exact: true }).waitFor()

  // (1) the list shows the Dikirim Retur, the sidebar entry exists, and the Retur masuk tab reads status=sent across all outlets
  await page.getByRole('cell', { name: 'RT-2026-00001' }).waitFor()
  check((await page.getByRole('row', { name: /RT-2026-00001/ }).textContent())?.includes('Dikirim') === true, 'the row carries the Dikirim chip')
  check(await navItem(page, 'storeReturns').isVisible(), 'the sidebar lists Retur ke Gudang')
  const incomingRequest = page.waitForRequest((r) => {
    const u = new URL(r.url())
    return u.pathname.endsWith('/inventory/store-returns') && u.searchParams.get('status') === 'sent' && u.searchParams.get('outletId') === 'all'
  })
  await page.getByRole('tab', { name: 'Retur masuk' }).click()
  await incomingRequest
  await page.getByRole('cell', { name: 'RT-2026-00001' }).waitFor()
  check(listCalls.some((q) => q.get('status') === 'sent' && q.get('outletId') === 'all'), `Retur masuk asks status=sent&outletId=all: ${listCalls.map(String)}`)
  results.push({ step: 'list-and-retur-masuk-tab' })

  // (2) a new Retur: the reasons come in the fixed order, an unfinished line is refused before any write, and the save is one keyed POST
  await page.getByRole('tab', { name: 'Retur outlet' }).click()
  await page.getByLabel('Cakupan outlet').selectOption(OUTLET)
  await page.getByRole('button', { name: 'Buat retur', exact: true }).click()
  await page.getByRole('heading', { name: 'Retur ke Gudang Baru', exact: true }).waitFor()
  await page.getByLabel('Gudang tujuan').selectOption(WAREHOUSE)
  await page.getByLabel('Produk', { exact: true }).selectOption({ label: 'Parfum A · 30ml (PA-30)' })
  await page.getByRole('button', { name: 'Tambah', exact: true }).click()
  const reason = page.getByLabel('Alasan Parfum A 30ml')
  const labels = await reason.locator('option').allTextContents()
  const expected = ['Pilih alasan…', 'Barang rusak', 'Salah kirim', 'Salah varian', 'Overstock', 'Barang tidak sesuai', 'Produk tidak layak jual', 'Produk cacat', 'Mendekati kedaluwarsa', 'Alasan lainnya']
  check(JSON.stringify(labels) === JSON.stringify(expected), `reason order ${JSON.stringify(labels)}`)
  await page.getByLabel('Jumlah Parfum A 30ml').fill('2')
  await page.getByRole('button', { name: 'Simpan draf', exact: true }).click()
  await page.getByText('Alasan retur tidak valid.').waitFor()
  await reason.selectOption('other')
  await page.getByRole('button', { name: 'Simpan draf', exact: true }).click()
  await page.getByText('Alasan lainnya wajib diisi catatan.').waitFor()
  check(posts.length === 0, 'a refused line writes nothing')
  await reason.selectOption('damaged')
  await page.getByRole('button', { name: 'Simpan draf', exact: true }).click()
  await page.getByRole('heading', { name: 'RT-2026-00002', exact: true }).waitFor()
  check(posts.length === 1 && posts[0].path.endsWith('/inventory/store-returns') && !!posts[0].key, `one keyed create, got ${JSON.stringify(posts)}`)
  const body = posts[0].body
  check(body.warehouseId === WAREHOUSE && body.lines.length === 1 && body.lines[0].productId === PRODUCT && body.lines[0].variantSize === '30ml'
    && body.lines[0].qty === 2 && body.lines[0].reasonCode === 'damaged', `create body ${JSON.stringify(body)}`)
  await page.getByText('Barang rusak').first().waitFor()
  results.push({ step: 'create-with-reasons-one-keyed-post' })

  // (3) Persetujuan Stok lists the Retur under its own Jenis
  await deepLink(page, '#/persetujuan-stok')
  await page.getByRole('cell', { name: 'RT-2026-00002' }).waitFor()
  check((await page.getByRole('row', { name: /RT-2026-00002/ }).textContent())?.includes('Retur ke Gudang') === true, 'the queue row names the kind')
  const kindRequest = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith('/inventory/approvals') && new URL(r.url()).searchParams.get('kind') === 'store_return')
  await page.getByLabel('Jenis').selectOption('store_return')
  await kindRequest
  await page.waitForFunction(() => location.hash.includes('jenis=store_return'))
  check(approvalCalls.some((q) => q.get('kind') === 'store_return'), `queue asks kind=store_return: ${approvalCalls.map(String)}`)
  results.push({ step: 'persetujuan-stok-lists-retur' })

  // (4) check-in: the live sum check disables the button, a note is required for Rusak or Hilang, and the confirm is one keyed POST
  await deepLink(page, `#/retur-gudang/${RETURN_ID}`)
  await page.getByRole('heading', { name: 'RT-2026-00001', exact: true }).waitFor()
  const confirm = page.getByRole('button', { name: 'Terima di gudang', exact: true })
  const good = page.getByLabel('Baik Parfum A 30ml'), damaged = page.getByLabel('Rusak Parfum A 30ml'), missing = page.getByLabel('Hilang Parfum A 30ml')
  check(await confirm.isEnabled(), 'untouched counts (all Baik) add up, so the button starts enabled')
  await good.fill('3')
  await damaged.fill('1')
  await page.getByText('harus sama dengan jumlah dikirim').waitFor()
  check(await confirm.isDisabled(), '3 + 1 + 0 is not 5: the button is disabled')
  await missing.fill('1')
  await page.getByText('harus sama dengan jumlah dikirim').waitFor({ state: 'detached' })
  check(await confirm.isDisabled(), 'Rusak/Hilang without a note keeps the button disabled')
  await page.getByLabel('Catatan (wajib bila ada Rusak atau Hilang)').fill('Satu pecah, satu hilang')
  check(await confirm.isEnabled(), 'a note enables the button')
  check(posts.length === 1, 'nothing is sent before the confirm')
  await confirm.click()
  await page.getByText(/3 baik, 1 rusak, 1 hilang/).last().waitFor()
  await page.getByRole('button', { name: 'Periksa lagi' }).click()
  check(posts.length === 1 && await good.inputValue() === '3', 'review preserves counts and writes nothing')
  await confirm.click()
  await page.getByRole('button', { name: 'Catat penerimaan' }).click()
  // The status chain includes future steps, even before check-in. Wait for the recorded receipt.
  await page.getByText(/Diterima gudang: MV Admin/).waitFor()
  const checkIns = posts.filter((p) => p.path.endsWith('/check-in'))
  check(checkIns.length === 1 && !!checkIns[0].key, `exactly one keyed check-in, got ${JSON.stringify(checkIns)}`)
  const sent = checkIns[0].body
  check(sent.note === 'Satu pecah, satu hilang' && sent.lines.length === 1 && sent.lines[0].lineId === LINE_ID
    && sent.lines[0].goodQty === 3 && sent.lines[0].damagedQty === 1 && sent.lines[0].missingQty === 1, `check-in body ${JSON.stringify(sent)}`)
  check((await confirm.count()) === 0, 'the count form is gone once checked in')
  results.push({ step: 'check-in-sum-note-one-keyed-post' })

  // (5) the transfer of a Retur says so and offers neither Terima nor Batalkan
  await deepLink(page, `#/inventori/transfer/${TRANSFER_ID}`)
  await page.getByRole('heading', { name: 'TRF-RT-1' }).waitFor()
  await page.getByText('Bagian dari Retur RT-2026-00001. Terima dan batalkan lewat Retur ke Gudang.').waitFor()
  check(await page.getByRole('button', { name: 'Buka Retur', exact: true }).isVisible(), 'the banner links to the Retur')
  for (const name of ['Terima', 'Terima paksa', 'Batalkan']) {
    check((await page.getByRole('button', { name, exact: true }).count()) === 0, `no ${name} button on a Retur transfer`)
  }
  results.push({ step: 'transfer-banner-no-receive-cancel' })

  // (6) Stok Keluar: a damaged write-out points at Retur ke Gudang
  await deepLink(page, `#/inventori/stok-masuk-keluar/baru?lokasi=outlet%3A${OUTLET}&produk=${PRODUCT}%7C30ml&arah=keluar`)
  await page.getByLabel('Alasan Parfum A · 30ml').selectOption('damaged')
  await page.getByText('Barang dikirim balik ke gudang? Pakai Retur ke Gudang.').waitFor()
  results.push({ step: 'stok-keluar-hint' })

  return results
}
