// Kartu Stok (S1, D3a): the Ringkasan row opens the card (its SKU and location ride in the URL), the saldo header
// and rows render, paging and the Hadiah chip reach the API as the right query, Unduh CSV saves the server file,
// and on an outlet the Barang Masuk / Penyesuaian shortcuts open a Stok Masuk/Keluar document
// (synthetic API, no real backend).
import type { ScenarioPage } from './fixture'
import { openBackoffice, openTab } from './fixture'
import { BO_SHOT_VIEWPORTS, captureShot } from './shots'

const OUTLET = '00000000-0000-4000-8f69-0000000000a1'
const PRODUCT = '00000000-0000-4000-8f69-0000000000c1'
const RECEIPT_ID = '00000000-0000-4000-8f69-0000000000f8'
const CSV = 'id,jenis,saldo\r\nmv-1,sale,-3\r\n'

const row = (seq: number, kind: string, qty: number, after: number, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8f69-00000000010${seq}`, seq, occurredAt: '2026-01-03T05:00:00Z', recordedAt: '2026-01-03T05:00:01Z',
  kind, locationType: 'outlet', locationId: OUTLET, locationName: 'MV Outlet', productId: PRODUCT, productName: 'Canvas Bag',
  variantSize: 'Std', sku: 'CB-STD', qty, qtyBefore: after - qty, qtyAfter: after, refType: 'order', refNumber: `INV-${seq}`,
  flags: [] as string[], isGiveaway: false, ...over,
})

const RECEIPT = row(1, 'receipt', 5, 5, { refType: 'goods_receipt', refId: RECEIPT_ID, refNumber: undefined, isWarranty: true })
// an offline sale: occurred on Jan 3, recorded on Jan 5 (the late badge)
const SHORTAGE = row(2, 'sale', -7, -2, { flags: ['shortage'], recordedAt: '2026-01-05T02:00:00Z' })
const GIVEAWAY = row(3, 'sale', -1, -3, { isGiveaway: true, refNumber: 'INV-3' })
const SUMMARY = { opening: 0, totalIn: 5, totalOut: 8, closing: -3 }
// the Pergerakan Total row (server sums over every SKU of the search, all pages): distinctive numbers, not the row's
const TOTALS = { opening: 11, buckets: { masuk: 47, penjualan: -29, refund: 2, transfer: 0, penyesuaian: -4, hadiah: -3 }, masukGaransi: 5, closing: 24 }
const DEAD_ROW = {
  outletId: OUTLET, outletName: 'MV Outlet', productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD',
  stock: 4, inTransit: 0, stockedSince: '2026-01-03T05:00:00Z',
}
// spec §5 worked example: avg 2/day (60 in 30 days), PAR 10, Maks 50, on hand 8, in transit 6, nothing requested -> Min 10 with source PAR, Saran 26
const LEVEL_ROW = {
  outletId: OUTLET, outletName: 'MV Outlet', productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD',
  stock: 8, inTransit: 6, outstanding: 0, soldLast30: 60, sellingDays: 30, leadTimeDays: 3, parLevel: 10, maxLevel: 50,
  min: 10, minSource: 'par', target: 40, saran: 26, daysOfInventory: 4,
}
const OVER_ROW = { ...LEVEL_ROW, stock: 60, min: undefined, minSource: undefined, target: undefined, saran: undefined, over: 10, daysOfInventory: 60 }

export const stockCardFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
  const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
  const listCalls: URLSearchParams[] = []
  const summaryCalls: URLSearchParams[] = []
  const exportCalls: URLSearchParams[] = []
  const skuCalls: URLSearchParams[] = []
  const deadCalls: URLSearchParams[] = []
  const levelCalls: URLSearchParams[] = []
  const movementOutletHeaders: Array<string | undefined> = []
  const receiptPosts: Array<{ query: URLSearchParams; body: Record<string, unknown>; key: string | undefined }> = []
  const adjustPosts: Array<{ query: URLSearchParams; body: Record<string, unknown>; key: string | undefined }> = []
  let denySummary = true
  let failNextReceipt = true

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/inventory/overview')) return route.fulfill({ json: {
      locations: [{ kind: 'outlet', id: OUTLET, name: 'MV Outlet' }, { kind: 'warehouse', id: 'wh', name: 'Gudang' }],
      rows: [
        { productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD', total: 15,
          cells: [{ locationId: OUTLET, stock: 2, belowPar: true }, { locationId: 'wh', stock: 13 }] },
        { productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Large', sku: 'CB-L', total: 12,
          cells: [{ locationId: OUTLET, stock: 12, belowPar: false }] },
      ],
    } })
    if (path.endsWith('/inventory/movements/skus')) {
      skuCalls.push(url.searchParams)
      return route.fulfill({ json: { data: [{ productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD' }] } })
    }
    if (path.endsWith('/inventory/movements/summary')) {
      summaryCalls.push(url.searchParams)
      if (denySummary) return route.fulfill({ status: 403, json: { error: 'lokasi di luar cakupan akun' } })
      return route.fulfill({ json: {
        data: [{ productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD', opening: 0, closing: -3, buckets: { masuk: 5, penjualan: -7, refund: 0, transfer: 0, penyesuaian: 0, hadiah: -1 }, masukGaransi: 5, inByKind: { receipt: 5 }, outByKind: { sale: 8 } }],
        meta: { total: 1, page: 1, limit: 25 },
        totals: TOTALS,
      } })
    }
    if (path.endsWith('/inventory/dead-stock')) {
      deadCalls.push(url.searchParams)
      return route.fulfill({ json: {
        data: [DEAD_ROW], meta: { total: 1, page: 1, limit: 25 }, summary: { variants: 1, units: 4, outlets: 1 }, deadDays: 90, savedDeadDays: 90,
      } })
    }
    if (path.endsWith('/inventory/stock-levels')) {
      levelCalls.push(url.searchParams)
      const low = url.searchParams.get('kind') === 'low'
      return route.fulfill({ json: {
        data: [low ? LEVEL_ROW : OVER_ROW], meta: { total: 1, page: 1, limit: 50 },
        summary: { variants: 1, outlets: 1, saranUnits: low ? 26 : 0 }, kind: low ? 'low' : 'over',
      } })
    }
    if (path.endsWith(`/inventory/goods-receipts/${RECEIPT_ID}`)) {
      return route.fulfill({ json: {
        id: RECEIPT_ID, locationType: 'outlet', locationId: OUTLET, locationName: 'MV Outlet', source: 'warranty',
        supplier: 'Garansi toko', createdAt: '2026-01-03T05:00:00Z', createdByName: 'MV Admin',
        items: [{ productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD', qty: 5 }],
      } })
    }
    if (path.endsWith('/transfers/location-stock')) {
      return route.fulfill({ json: { data: [{ productId: PRODUCT, productName: 'Canvas Bag', variantSize: 'Std', sku: 'CB-STD', stock: -3 }] } })
    }
    if (path.endsWith('/inventory/goods-receipt') && req.method() === 'POST') {
      receiptPosts.push({ query: url.searchParams, body: JSON.parse(req.postData() ?? '{}') as Record<string, unknown>, key: req.headers()['idempotency-key'] })
      // the first attempt fails (the answer may be lost): the retry must carry the same key
      if (failNextReceipt) {
        failNextReceipt = false
        return route.fulfill({ status: 503, json: { error: 'layanan sementara tidak tersedia' } })
      }
      return route.fulfill({ json: { ok: true } })
    }
    if (path.endsWith('/inventory/adjust') && req.method() === 'POST') {
      adjustPosts.push({ query: url.searchParams, body: JSON.parse(req.postData() ?? '{}') as Record<string, unknown>, key: req.headers()['idempotency-key'] })
      return route.fulfill({ json: { ok: true } })
    }
    if (path.endsWith('/inventory/movements/export')) {
      exportCalls.push(url.searchParams)
      return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: CSV })
    }
    if (path.endsWith('/inventory/movements')) {
      const q = url.searchParams
      listCalls.push(q)
      movementOutletHeaders.push(req.headers()['x-outlet-id'])
      if (q.get('giveaway') === 'true') return route.fulfill({ json: { data: [GIVEAWAY], summary: SUMMARY } })
      if (q.get('cursor') === 'c1') return route.fulfill({ json: { data: [RECEIPT] } })
      return route.fulfill({ json: { data: [GIVEAWAY, SHORTAGE], nextCursor: 'c1', summary: SUMMARY } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)

  await openTab(page, 'warehouses', 'overview')
  const matrix = page.getByRole('table', { name: 'Stok produk per lokasi' })
  await matrix.getByText('CB-L', { exact: true }).waitFor()
  const low = page.getByRole('checkbox', { name: 'Di bawah PAR (1)' })
  await low.check()
  await matrix.getByText('CB-L', { exact: true }).waitFor({ state: 'detached' })
  check((await matrix.locator('tbody tr').count()) === 1, 'only one variant needs attention')
  await matrix.getByText('Semua lokasi: 15').waitFor()
  await page.getByRole('button', { name: 'MV Outlet', exact: true }).click()
  await page.getByRole('button', { name: 'Kembali ke Ikhtisar' }).click()
  await matrix.getByText('CB-STD', { exact: true }).waitFor()
  check(await low.isChecked(), 'return from a location restores the PAR filter')
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 720 })
  check(await matrix.evaluate(t => t.scrollWidth <= t.parentElement!.clientWidth), 'phone matrix fits without sideways scroll')
  await page.getByLabel('Jenis lokasi', { exact: true }).selectOption('warehouse')
  await matrix.getByText('CB-L', { exact: true }).waitFor()
  check(await low.count() === 0, 'outlet PAR does not filter warehouse stock')
  if (viewport) await page.setViewportSize(viewport)
  results.push({ step: 'par-filter-and-location-return' })
  await page.locator('[data-tab-key="pergerakan"]').click()
  // a refused read shows its error, not the empty-state text
  await page.getByRole('alert').filter({ hasText: /lokasi di luar cakupan/ }).waitFor()
  check(await page.getByText('Tidak ada pergerakan stok dalam rentang waktu ini').count() === 0, 'empty state shown next to the error')
  results.push({ step: 'summary-error' })
  denySummary = false
  await page.getByLabel('Cari produk, SKU, atau barcode', { exact: true }).fill('canvas')
  const summaryRow = page.getByRole('row', { name: /Canvas Bag/ })
  await summaryRow.waitFor()
  for (const h of ['Masuk', 'Penjualan', 'Refund', 'Transfer', 'Penyesuaian', 'Hadiah']) await page.getByRole('columnheader', { name: h, exact: true }).waitFor()
  await summaryRow.getByText('-7', { exact: true }).waitFor()
  check(summaryCalls.some((q) => q.get('locationType') === 'outlet' && q.get('locationId') === OUTLET && !!q.get('from') && !!q.get('to')), 'summary query')
  // the Total row carries the server totals (all pages), not a sum of the visible row
  const totalRow = page.getByRole('row', { name: /^Total/ })
  await totalRow.waitFor()
  for (const n of ['11', '+47', '-29', '24']) await totalRow.getByText(n, { exact: true }).first().waitFor()
  results.push({ step: 'ringkasan', calls: summaryCalls.length })

  await summaryRow.click()
  await page.getByText('Canvas Bag · Std (CB-STD)').first().waitFor()
  await page.getByText('Saldo Akhir').first().waitFor()
  await page.getByRole('button', { name: 'Tambah penyesuaian', exact: true }).waitFor()
  // the badges sit in their own rows, next to the chips of the same names
  await page.getByRole('row', { name: /INV-3/ }).getByText('Hadiah', { exact: true }).waitFor()
  await page.getByRole('row', { name: /INV-2/ }).getByText('Minus', { exact: true }).waitFor()
  await page.getByText('Tercatat terlambat', { exact: true }).waitFor()
  // the SKU and the location are in the URL, so the card can be bookmarked
  const cardHash = new URL(page.url()).hash
  check(cardHash.startsWith('#/inventori/stok/kartu-stok?') && cardHash.includes(`sku=${PRODUCT}%7CStd`) && cardHash.includes(`lokasi=outlet%3A${OUTLET}`), `card url ${cardHash}`)
  const first = listCalls.find((q) => !q.get('cursor') && !q.get('giveaway'))
  check(!!first && first.get('productId') === PRODUCT && first.get('variantSize') === 'Std' && first.get('locationId') === OUTLET, 'card query')
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'b3-kartu-stok', BO_SHOT_VIEWPORTS)
  results.push({ step: 'card-opens-on-sku', query: first?.toString() })

  await page.getByRole('button', { name: 'Muat lebih banyak' }).click()
  await page.getByRole('button', { name: 'Dokumen barang masuk', exact: true }).waitFor()
  check(listCalls.some((q) => q.get('cursor') === 'c1'), 'cursor sent')
  await page.getByRole('button', { name: 'Muat lebih banyak' }).waitFor({ state: 'detached' })
  results.push({ step: 'paging', rows: 3 })

  // Pergerakan buckets are signed columns, Garansi is marked on the receipt row
  await page.getByText('Garansi', { exact: true }).waitFor()
  // the Dokumen cell of the receipt row opens the receipt in place
  await page.getByRole('button', { name: 'Dokumen barang masuk', exact: true }).click()
  const heading = page.getByRole('heading', { name: 'Barang Masuk', exact: true })
  await heading.waitFor()
  await page.getByText('Penggantian garansi', { exact: true }).waitFor()
  await page.getByRole('cell', { name: 'Canvas Bag', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Tutup' }).last().click()
  await heading.waitFor({ state: 'detached' })
  results.push({ step: 'document-link' })

  // on an outlet both shortcuts open a Stok Masuk/Keluar document for this SKU (and Masuk for "Tambah barang masuk")
  const stockIoHeading = page.getByRole('heading', { name: 'Dokumen Stok Masuk/Keluar Baru', exact: true })
  const openStockIo = async (button: string) => {
    await page.getByRole('button', { name: button, exact: true }).click()
    await stockIoHeading.waitFor()
    const hash = new URL(page.url()).hash
    check(hash.startsWith('#/inventori/stok-masuk-keluar/baru?') && hash.includes(`lokasi=outlet%3A${OUTLET}`) && hash.includes(`produk=${PRODUCT}%7CStd`), `stock io url ${hash}`)
    check(receiptPosts.length === 0 && adjustPosts.length === 0, 'an outlet shortcut must not post a goods receipt or an adjustment')
    await page.goBack()
    await page.getByText('Saldo Akhir').first().waitFor()
    return hash
  }
  const goodsIn = await openStockIo('Tambah barang masuk')
  check(goodsIn.includes('arah=masuk'), `goods-in shortcut direction ${goodsIn}`)
  results.push({ step: 'shortcut-goods-in-opens-stock-io' })
  const adjust = await openStockIo('Tambah penyesuaian')
  check(!adjust.includes('arah='), `adjust shortcut has no direction ${adjust}`)
  results.push({ step: 'shortcut-adjust-opens-stock-io' })

  await page.getByRole('button', { name: 'Hadiah', exact: true }).click()
  await page.getByRole('row', { name: /INV-2/ }).waitFor({ state: 'detached' }) // only the giveaway row is left
  check(listCalls.some((q) => q.get('giveaway') === 'true'), 'giveaway filter sent')
  results.push({ step: 'giveaway-chip' })

  // the SKU picker uses its own cheap endpoint, never the summary
  const summaryBefore = summaryCalls.length
  await page.getByRole('button', { name: 'Hapus pilihan SKU' }).click()
  await page.getByLabel('SKU / barcode / nama').fill('canvas')
  await page.getByRole('option', { name: 'Canvas Bag · Std (CB-STD)' }).click()
  check(skuCalls.some((q) => q.get('q') === 'canvas' && q.get('locationId') === OUTLET), 'sku picker query')
  check(summaryCalls.length === summaryBefore, 'sku picker must not call the summary')
  results.push({ step: 'sku-picker' })

  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh CSV' }).click()
  const download = await waiting
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream()) as AsyncIterable<Buffer>) chunks.push(chunk)
  const saved = Buffer.concat(chunks).toString('utf8')
  check(download.suggestedFilename().startsWith('kartu-stok_') && saved.includes('mv-1,sale,-3'), `download ${download.suggestedFilename()}`)
  check(exportCalls.length === 1 && exportCalls[0].get('giveaway') === 'true' && !!exportCalls[0].get('from') && !!exportCalls[0].get('to'), 'export query')
  results.push({ step: 'csv', file: download.suggestedFilename() })

  // Daftar Stok: the dead-stock list of the outlet; a row opens that SKU's Kartu Stok at that outlet
  await page.evaluate(() => { window.location.hash = '#/inventori/stok/daftar-stok' })
  await page.getByText('1 varian · 4 unit · 1 outlet', { exact: true }).waitFor()
  await page.getByText('Belum pernah terjual', { exact: true }).waitFor()
  check(deadCalls.length > 0 && deadCalls.every((q) => q.get('outletId') === 'all'), `dead-stock query ${deadCalls.map(String)}`)
  const movementsBefore = movementOutletHeaders.length
  await page.getByRole('row', { name: /Canvas Bag/ }).click()
  await page.getByText('Saldo Akhir').first().waitFor()
  const deadCard = new URL(page.url()).hash
  check(deadCard.startsWith('#/inventori/stok/kartu-stok?') && deadCard.includes(`lokasi=outlet%3A${OUTLET}`) && deadCard.includes(`sku=${PRODUCT}%7CStd`), `daftar row url ${deadCard}`)
  check(movementOutletHeaders.slice(movementsBefore).includes(OUTLET), `movements x-outlet-id ${movementOutletHeaders.slice(movementsBefore)}`)
  results.push({ step: 'daftar-stok-row-opens-card', hash: deadCard })

  // Stok rendah: the worked example row (Min from PAR, Saran 26); a row opens that outlet's Kartu Stok; Stok berlebih asks kind=over
  await page.evaluate(() => { window.location.hash = '#/inventori/stok/daftar-stok' })
  await page.getByText('1 varian · 4 unit · 1 outlet', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Stok rendah', exact: true }).click()
  await page.getByText('1 varian · 1 outlet · saran 26 unit', { exact: true }).waitFor()
  await page.getByRole('cell', { name: /^10\s*PAR$/ }).waitFor()
  await page.getByRole('cell', { name: '26', exact: true }).waitFor()
  const lowCall = levelCalls.find((q) => q.get('kind') === 'low')
  check(!!lowCall && lowCall.get('outletId') === 'all', `low query ${levelCalls.map(String)}`)
  await page.getByRole('row', { name: /Canvas Bag/ }).click()
  await page.getByText('Saldo Akhir').first().waitFor()
  const lowCard = new URL(page.url()).hash
  check(lowCard.startsWith('#/inventori/stok/kartu-stok?') && lowCard.includes(`lokasi=outlet%3A${OUTLET}`), `low row url ${lowCard}`)
  results.push({ step: 'stok-rendah-saran', hash: lowCard })
  await page.goBack()
  await page.getByText('1 varian · 1 outlet · saran 26 unit', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Stok berlebih', exact: true }).click()
  await page.getByText('1 varian · 1 outlet', { exact: true }).waitFor()
  check(levelCalls.some((q) => q.get('kind') === 'over'), `over query ${levelCalls.map(String)}`)
  results.push({ step: 'stok-berlebih' })
  return results
}
