// Report tables keep every column on common laptop screens: Transaksi, Shift and Bundle at 1366 and 1280 px wide with
// the sidebar open show all their columns, with no sideways scroll on the page or in the table and no clipped money.
// Also: the digits 0-9 are drawn with one font, so ten "1"s and ten "8"s measure the same width, in the app and in a
// printed sheet (synthetic API, no real backend).
import type { ScenarioPage } from './fixture'
import { deepLink, openBackoffice } from './fixture'

const OUTLET = '00000000-0000-4000-8f6e-0000000000a1'
const NOW = '2026-01-03T05:00:00Z'
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }

const order = (n: number) => ({
  id: `00000000-0000-4000-8f6e-${String(n).padStart(12, '0')}`, orderNumber: `INV-C-${1000 + n}`, outletId: OUTLET, cashierId: 'c1',
  cashierName: 'Kasir Contoh Panjang', customerId: null, customerName: 'Pelanggan Contoh Panjang', status: 'completed', paymentMethod: 'cash',
  subtotal: 12345678, discountAmount: 0, taxAmount: 0, total: 12345678, change: 0, createdAt: NOW,
  items: [{ id: `00000000-0000-4000-8f6e-${String(500 + n).padStart(12, '0')}`, lineNo: 0, productId: 'p1', productName: 'Parfum', variantSize: '', quantity: 3,
    unitPrice: 4115226, price: 4115226, subtotal: 12345678, netAmount: 12345678, refundedQty: 0 }],
  refunds: [],
})
const shift = (n: number) => ({
  id: `shift-${n}`, outletId: OUTLET, outletName: 'MV Outlet', cashierName: 'Kasir Contoh Panjang', status: 'closed', openedAt: NOW, closedAt: NOW,
  startingCash: 0, closingCash: 98765432, totalSales: 98765432, totalOrders: 1234, totalRefunds: 1234567, cashSales: 98765432, cardSales: 0, transferSales: 0, qrisSales: 0,
})
const bundleRows = [1, 2, 3].map((n) => ({
  productId: `p${n}`, productName: `Aroma Contoh ${n}`, line: 'regular', lineLabel: 'Reguler', size: '100 ml', bundles: 1234, revenue: 123456789, discount: 12345678,
}))

const refundRow = (n: number) => ({
  id: `00000000-0000-4000-8f6e-${String(2000 + n).padStart(12, '0')}`, orderId: `00000000-0000-4000-8f6e-${String(2100 + n).padStart(12, '0')}`, orderNumber: `INV-F-${n}`,
  outletId: OUTLET, outletName: 'MV Outlet', cashierName: 'Kasir Contoh Panjang', seq: 1, scope: 'full', amount: 12345678, computedAmount: 12345678, claimedAmount: null,
  amountWarning: null, paymentMethod: 'cash', reason: 'Rusak atau cacat saat diterima pelanggan', reasonCode: 'rusak_cacat', refundedByName: 'Admin Contoh Panjang', refundedAt: NOW,
  refundBusinessDate: '2026-01-03', items: [{ orderItemId: 'i1', lineNo: 0, productName: 'Parfum', variantSize: '', quantity: 1, amount: 12345678 }],
})
const voidRow = (n: number) => ({
  orderId: `sale-${n}`, orderNumber: `VOID-${n}`, kind: 'void', state: 'replaced', businessDate: '2026-01-02', outletName: 'MV Outlet', soldByName: 'Kasir Contoh Panjang',
  voidedByName: 'Admin Contoh Panjang', voidedAt: NOW, afterClose: true, source: 'backoffice', reasonCode: 'salah_barang', originalTotal: 12345678, countedLines: 1,
  originalTenders: [{ method: 'cash', amount: 12345678 }], replacementOrderNumber: `REPL-${n}`, replacementTotal: 12345678, replacementStanding: true,
  replacementTenders: [{ method: 'cash', amount: 12345678 }], correctionAmount: -1234567,
})
const codeRow = (n: number) => ({
  code: `KODE-PANJANG-${n}`, promotionName: 'Promo Akhir Tahun Contoh', redemptions: 1234, valueGiven: 12345678, usageCount: 1234, usageLimit: 5000, remaining: 3766, status: 'aktif',
})
const oversellRow = {
  id: 'r1', orderId: 'o1', orderNumber: 'MND-000057', outletName: 'MV Outlet', sku: 'SKU1', productName: 'Vanilla Mango', variantSize: '2 ml', kind: 'shortage',
  quantity: 2, stockBefore: 1, stockAfter: -1, shortfall: 1, currentStock: 0, cashierName: 'Sari Wulandari', channel: 'sync', orderStatus: 'completed',
  soldAt: NOW, recordedAt: NOW, shiftId: null, deviceId: null, acknowledgedAt: null,
}

const stub = async (page: ScenarioPage, full = false) => {
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const meta = (total: number) => ({ total, page: Number(url.searchParams.get('page') ?? 1), limit: Number(url.searchParams.get('limit') ?? 50) })
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/orders')) return route.fulfill({ json: { data: [order(1), order(2), order(3)], meta: meta(3) } })
    if (path.endsWith('/shifts')) return route.fulfill({ json: { data: [shift(1), shift(2), shift(3)], meta: meta(3) } })
    if (path.endsWith('/bundle-report')) {
      return route.fulfill({ json: { data: bundleRows, totals: { bundles: 3702, revenue: 370370367, discount: 37036034 } } })
    }
    if (path.endsWith('/refund-report')) {
      const rows = full ? [refundRow(1), refundRow(2)] : []
      return route.fulfill({ json: { summary: { count: rows.length, totalAmount: 24691356, flaggedCount: 0 }, data: rows, meta: meta(rows.length) } })
    }
    if (path.endsWith('/void-report')) {
      const rows = full ? [voidRow(1), voidRow(2)] : []
      return route.fulfill({ json: { data: rows, meta: meta(rows.length), totals: { voids: rows.length, originalTotal: 24691356, replacementTotal: 24691356, correctionTotal: -1234567 }, byReason: [] } })
    }
    if (path.endsWith('/discount-code-report')) {
      const rows = full ? [codeRow(1), codeRow(2)] : []
      return route.fulfill({ json: { summary: { totalRedemptions: 2468, totalValue: 24691356, distinctCodes: 2 }, data: rows, meta: meta(rows.length) } })
    }
    if (path.endsWith('/oversell-report/open-count')) return route.fulfill({ json: { data: { openCount: 2 } } })
    if (path.endsWith('/oversell-report')) {
      const rows = full ? [oversellRow, { ...oversellRow, id: 'r2' }] : []
      return route.fulfill({ json: { data: rows, meta: meta(rows.length), summary: { orders: rows.length, lines: rows.length, totalShortfall: rows.length, activeShortfall: rows.length, reversedShortfall: 0, openCount: rows.length, byProduct: [], byCashier: [] } } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
}

/** Every header of the report table, whether it shows, and the sideways overflow found anywhere in the table or page. */
const measure = (page: ScenarioPage) => page.evaluate(() => {
  const table = document.querySelector('.trx-table table') as HTMLElement | null
  const heads = table ? [...table.querySelectorAll('thead th')].map((th) => ({ text: (th.textContent ?? '').trim(), shown: (th as HTMLElement).offsetParent !== null })) : []
  const clipped = table
    ? [...table.querySelectorAll('td, th')].filter((c) => (c as HTMLElement).offsetParent !== null && c.scrollWidth > c.clientWidth + 1).map((c) => (c.textContent ?? '').trim().slice(0, 30))
    : []
  let scroller: HTMLElement | null = table
  const tableScroll: string[] = []
  while (scroller && scroller !== document.body) {
    if (scroller.scrollWidth > scroller.clientWidth + 1) tableScroll.push(scroller.tagName + '.' + scroller.className.toString().slice(0, 40))
    scroller = scroller.parentElement
  }
  // A money amount ("Rp 12.345.678") must stay on one line: a cell that wraps it would read as a different number.
  const wrapped = table
    ? [...table.querySelectorAll('td')].filter((c) => (c as HTMLElement).offsetParent !== null).flatMap((c) => {
        const text = (c.textContent ?? '').trim()
        const money = text.match(/Rp\s?[\d.]+/)
        if (!money) return []
        const range = document.createRange()
        const node = [...c.querySelectorAll('*'), c].flatMap((el) => [...el.childNodes]).find((n) => n.nodeType === 3 && (n.textContent ?? '').includes(money[0].replace(/^Rp\s?/, '').slice(0, 3)))
        if (!node) return []
        range.selectNodeContents(node)
        return range.getClientRects().length > 1 ? [money[0]] : []
      })
    : []
  // A filter select must fit the text it shows (the native arrow takes about 24 px).
  const ctx = document.createElement('canvas').getContext('2d')!
  const cutOff = [...document.querySelectorAll<HTMLSelectElement>('[role=search] select')].filter((sel) => sel.offsetParent !== null).flatMap((sel) => {
    const cs = getComputedStyle(sel)
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const room = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24
    const chosen = sel.selectedOptions[0]?.text ?? ''
    return ctx.measureText(chosen).width > room ? [chosen] : []
  })
  const doc = document.documentElement
  return { heads, clipped, wrapped, cutOff, tableScroll, pageScroll: doc.scrollWidth > doc.clientWidth + 1 }
})

const VIEWPORTS = [{ width: 1366, height: 768 }, { width: 1280, height: 720 }] as const
const REPORTS = [
  { hash: '#/laporan/transaksi', name: 'Transaksi', need: ['Kasir', 'Pelanggan', 'Pembayaran', 'Item', 'Status'] },
  { hash: '#/laporan/shift', name: 'Shift', need: ['Outlet', 'Transaksi', 'Waktu shift', 'Refund', 'Status', 'Penjualan'] },
  { hash: '#/laporan/bundle', name: 'Bundle', need: ['Lini', 'Ukuran', 'Diskon', 'Porsi pendapatan', 'Terjual', 'Pendapatan'] },
  { hash: '#/laporan/refund', name: 'Refund', need: ['Outlet refund', 'Diproses oleh', 'Alasan', 'Metode', 'Peringatan', 'Nominal refund'] },
  { hash: '#/laporan/pembatalan', name: 'Pembatalan', need: ['Outlet', 'Dibatalkan oleh', 'Alasan', 'Pengganti', 'Status', 'Total asli'] },
  { hash: '#/laporan/kode-diskon', name: 'Kode Diskon', need: ['Transaksi', 'Rata-rata diskon', 'Kuota terpakai', 'Sisa kuota', 'Status', 'Total diskon'] },
  { hash: '#/laporan/stok-minus', name: 'Stok Minus', need: ['No. struk', 'Outlet dan kasir', 'Stok', 'Jeda sinkron', 'Pemeriksaan', 'Kurang'] },
] as const

export const reportColumnsFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  await stub(page, true)
  await openBackoffice(page)
  for (const size of VIEWPORTS) {
    for (const report of REPORTS) {
      await page.setViewportSize(size)
      await deepLink(page, report.hash)
      await page.locator('.trx-table tbody tr').first().waitFor()
      const m = await measure(page)
      const hidden = report.need.filter((h) => !m.heads.some((c) => c.text === h && c.shown))
      check(hidden.length === 0, `${report.name} at ${size.width}: hidden columns ${hidden.join(', ')}`)
      check(!m.pageScroll, `${report.name} at ${size.width}: the page scrolls sideways`)
      check(m.tableScroll.length === 0, `${report.name} at ${size.width}: sideways scroll in ${m.tableScroll.join(' | ')}`)
      check(m.clipped.length === 0, `${report.name} at ${size.width}: clipped cells ${m.clipped.join(' | ')}`)
      check(m.cutOff.length === 0, `${report.name} at ${size.width}: filter text is cut off: ${m.cutOff.join(' | ')}`)
      check(m.wrapped.length === 0, `${report.name} at ${size.width}: money wraps over two lines ${m.wrapped.join(' | ')}`)
      results.push({ report: report.name, width: size.width, columns: m.heads.length })
    }
  }
  return results
}

/** Width of a string of digits in each weight. "screen" sets Poppins on a probe; "print" measures inside the real
 *  `.print-root > .print-sheet` (title h1 = 700, table cell = 400), which sets no font of its own. */
const digitWidths = (page: ScenarioPage, media: 'screen' | 'print') => page.evaluate(async (mode) => {
  const out: Record<string, number> = {}
  const width = (el: Element) => Math.round(el.getBoundingClientRect().width * 100) / 100
  if (mode === 'print') {
    const root = document.createElement('div')
    root.className = 'print-root'
    root.innerHTML = '<div class="print-sheet"><h1></h1><table class="sheet-table"><tbody><tr><td></td></tr></tbody></table></div>'
    document.body.append(root)
    for (const [weight, host] of [[700, root.querySelector('h1')!], [400, root.querySelector('td')!]] as const) {
      for (const digit of ['1', '8', '0']) {
        const span = document.createElement('span')
        span.textContent = digit.repeat(10)
        host.replaceChildren(span)
        await document.fonts.load(`${weight} 16px Poppins`, digit)
        out[`print:${weight}:${digit}`] = width(span)
      }
    }
    root.remove()
    return out
  }
  const host = document.createElement('div')
  host.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre'
  document.body.append(host)
  for (const weight of [400, 500, 600, 700]) {
    for (const digit of ['1', '8', '0']) {
      const span = document.createElement('span')
      span.style.cssText = `font:${weight} 16px Poppins, sans-serif`
      span.textContent = digit.repeat(10)
      host.append(span)
      await document.fonts.load(`${weight} 16px Poppins`, digit)
      out[`screen:${weight}:${digit}`] = width(span)
    }
  }
  host.remove()
  return out
}, media)

export const digitsFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  await stub(page)
  await openBackoffice(page)
  const same = (w: Record<string, number>, label: string, weights: number[]) => {
    for (const weight of weights) {
      const one = w[`${label}:${weight}:1`], eight = w[`${label}:${weight}:8`], zero = w[`${label}:${weight}:0`]
      check(one > 0 && one === eight && one === zero, `${label} weight ${weight}: ten 1s ${one}, ten 8s ${eight}, ten 0s ${zero}`)
    }
  }
  same(await digitWidths(page, 'screen'), 'screen', [400, 500, 600, 700])
  await page.emulateMedia({ media: 'print' })
  same(await digitWidths(page, 'print'), 'print', [400, 700])
  await page.emulateMedia({ media: 'screen' })
  results.push({ digits: 'equal width at 400, 500, 600 and 700 on screen, and in the real print sheet (title and table cell)' })
  // The letters still come from Poppins (the digit font covers only 0-9).
  const letters = await page.evaluate(async () => {
    await document.fonts.load('400 16px Poppins', 'i')
    const probe = (family: string) => { const s = document.createElement('span'); s.style.cssText = `font:400 16px ${family};position:absolute;visibility:hidden`; s.textContent = 'Rekapitulasi'; document.body.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w }
    return { poppins: probe('Poppins, sans-serif'), fallback: probe('sans-serif') }
  })
  check(letters.poppins !== letters.fallback, 'letters are still drawn with Poppins')
  return results
}

// ---- date edits replace the history entry --------------------------------------------------------------------------

const historyLength = (page: ScenarioPage) => page.evaluate(() => history.length)

export const dateHistoryFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  await stub(page)
  await openBackoffice(page)
  const cases = [
    { name: 'Transaksi', hash: '#/laporan/transaksi', from: (p: ScenarioPage) => p.locator('#orders-dari') },
    { name: 'Refund', hash: '#/laporan/refund', from: (p: ScenarioPage) => p.getByLabel('Dari', { exact: true }) },
    { name: 'Pembatalan', hash: '#/laporan/pembatalan', from: (p: ScenarioPage) => p.getByLabel('Dari', { exact: true }) },
    { name: 'Shift', hash: '#/laporan/shift', from: (p: ScenarioPage) => p.getByLabel('Dari', { exact: true }) },
  ]
  for (const c of cases) {
    await deepLink(page, c.hash)
    const field = c.from(page)
    await field.waitFor()
    await page.waitForTimeout(300)
    const before = await historyLength(page)
    await field.fill('2026-01-02')
    await page.waitForFunction(() => location.hash.includes('dari=2026-01-02'))
    await field.fill('2026-01-01')
    await page.waitForFunction(() => location.hash.includes('dari=2026-01-01'))
    const after = await historyLength(page)
    check(after === before, `${c.name}: two date edits added ${after - before} history entries`)
    results.push({ report: c.name, historyBefore: before, historyAfter: after })
  }
  return results
}

// ---- an opened row survives the 12 s reload -------------------------------------------------------------------------

const refundOrder = (refunded: boolean) => ({
  id: '00000000-0000-4000-8f6e-000000001000', orderNumber: 'INV-K-2001', outletId: OUTLET, cashierId: 'c1', cashierName: 'Kasir Dua', customerId: null, customerName: null,
  status: refunded ? 'partially_refunded' : 'completed', paymentMethod: 'cash', subtotal: 450000, discountAmount: 0, taxAmount: 0, total: 450000, change: 0, createdAt: NOW,
  ...(refunded ? { refundedAmount: 100000 } : {}),
  items: [
    { id: '00000000-0000-4000-8f6e-000000001800', lineNo: 0, productId: '00000000-0000-4000-8f6e-000000001900', productName: 'Parfum A', variantSize: '', quantity: 2, unitPrice: 100000, price: 100000, subtotal: 200000, netAmount: 200000, refundedQty: 0 },
  ],
  refunds: [],
})

export const orderStaysOpenFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  let gone = false
  let refundedDone = false
  const posts: string[] = []
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/refund') && req.method() === 'POST') { posts.push(path); refundedDone = true; return route.fulfill({ json: { data: refundOrder(true) } }) }
    if (/\/orders\/[^/]+$/.test(path) && req.method() === 'GET') return route.fulfill({ json: { data: refundOrder(refundedDone) } })
    if (path.endsWith('/orders')) {
      const q = new URL(req.url()).searchParams
      const rows = gone ? [] : [refundOrder(false)]
      return route.fulfill({ json: { data: rows, meta: { total: rows.length, page: Number(q.get('page') ?? 1), limit: Number(q.get('limit') ?? 50) } } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await page.clock.install() // the 12 s reload is fast-forwarded below instead of waited for
  await openBackoffice(page)
  await deepLink(page, '#/laporan/transaksi')
  await page.getByRole('button', { name: /INV-K-2001/ }).click()
  await page.getByRole('button', { name: 'Proses Refund' }).click()
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.locator('select').filter({ hasText: 'Pilih alasan' }).selectOption('rusak_cacat')

  // The next reload no longer has the order (it moved to another page, or off the filter): the form stays, with what was typed.
  gone = true
  await page.clock.fastForward(13_000)
  await page.locator('#order-stale').waitFor({ timeout: 30_000 })
  check((await page.getByLabel(/^Jumlah Parfum A/).innerText()) === '1', 'the picked quantity is still there')
  check((await page.locator('select').filter({ hasText: 'Pilih alasan' }).inputValue()) === 'rusak_cacat', 'the chosen reason is still there')
  check((await page.getByRole('button', { name: 'Proses Refund' }).count()) === 0, 'no new action can be started from the stale copy')
  results.push({ step: 'form-kept-when-row-left-the-page' })

  // The refund goes through, and the panel then shows the order's final state, loaded by id, though the list does not have it.
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByTestId('order-detail').getByText('Sebagian refund').waitFor({ timeout: 30_000 })
  check(posts.length === 1, `one refund post, got ${posts.length}`)
  results.push({ step: 'shows-the-final-state-after-the-refund-when-the-row-is-gone' })
  return results
}


export const oversellFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  let gone = false
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/oversell-report/open-count')) return route.fulfill({ json: { data: { openCount: gone ? 0 : 1 } } })
    if (path.endsWith('/oversell-report')) {
      const rows = gone ? [] : [oversellRow]
      return route.fulfill({ json: {
        data: rows, meta: { total: rows.length, page: 1, limit: 50 },
        summary: { orders: rows.length, lines: rows.length, totalShortfall: rows.length, activeShortfall: rows.length, reversedShortfall: 0, openCount: rows.length, byProduct: [], byCashier: [] },
      } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await page.clock.install() // the 12 s reload is fast-forwarded below instead of waited for
  await openBackoffice(page)
  await deepLink(page, '#/laporan/stok-minus')
  // The page tells auditors to read the sync delay before blaming a cashier.
  const note = page.getByText(/lihat kolom jeda sinkron sebelum menyimpulkan kesalahan kasir/)
  await note.waitFor()
  results.push({ step: 'page-note' })

  await page.getByRole('button', { name: /Vanilla Mango/ }).first().click()
  const detail = page.getByRole('dialog', { name: 'Detail stok minus' })
  await detail.waitFor()
  await detail.getByLabel('Catatan (opsional)').fill('Rak kedua sudah dicek')
  gone = true
  await page.clock.fastForward(13_000)
  await detail.getByText(/tidak ada di halaman yang dimuat sekarang/).waitFor({ timeout: 30_000 })
  check((await detail.getByLabel('Catatan (opsional)').inputValue()) === 'Rak kedua sudah dicek', 'the typed note is still there')
  results.push({ step: 'detail-kept-when-row-left-the-page' })
  return results
}

// ---- a profile that removes permissions says so and asks first -----------------------------------------------------

export const presetConfirmFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const puts: Array<Record<string, unknown>> = []
  const dewi = { id: '00000000-0000-4000-8f6e-0000000000d1', displayName: 'Dewi Kasir', email: 'dewi@example.test', role: 'cashier', outletId: OUTLET, outletIds: [OUTLET], allOutlets: false, isActive: true,
    permissions: ['process_refund', 'void_own_shift'] }
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith(`/users/${dewi.id}`) && req.method() === 'PUT') { puts.push(JSON.parse(req.postData() ?? '{}')); return route.fulfill({ json: { data: dewi } }) }
    if (path.endsWith('/users')) return route.fulfill({ json: { data: [dewi], meta: { total: 1, page: 1, limit: 200 } } })
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)
  await deepLink(page, '#/pengguna')
  await page.getByRole('button', { name: 'Edit Dewi Kasir' }).click()
  await page.getByLabel(/Profil akses \*/).selectOption('sales')

  // The preset replaces every permission, tablet ones included: say what goes and what comes.
  await page.getByText('Izin yang akan dihapus (1):').waitFor()
  check(/Proses Refund/.test(await page.getByText('Izin yang akan dihapus (1):').locator('..').innerText()), 'the removed permission is named')
  results.push({ step: 'removed-permissions-listed' })

  // Saving asks first and names the removed permission; Kembali sends nothing.
  await page.getByRole('button', { name: 'Simpan perubahan' }).click()
  const ask = page.getByRole('alertdialog')
  await ask.waitFor()
  check(/Proses Refund/.test(await ask.innerText()), 'the confirmation names the removed permission')
  await ask.getByRole('button', { name: 'Kembali' }).click()
  await ask.waitFor({ state: 'detached' })
  check(puts.length === 0, 'nothing is saved after Kembali')
  results.push({ step: 'cancel-saves-nothing' })

  await page.getByRole('button', { name: 'Simpan perubahan' }).click()
  await ask.waitFor()
  await ask.getByRole('button', { name: 'Simpan dan lepas akses' }).click()
  await page.getByText('Akses Dewi Kasir disimpan').waitFor()
  check(puts.length === 1 && JSON.stringify(puts[0].permissions) === JSON.stringify(['void_own_shift']), `saved ${JSON.stringify(puts)}`)
  results.push({ step: 'confirmed-save' })

  // The same loss through the manual list (no profile): unticking a permission asks too, and only the loss is named.
  await page.getByRole('button', { name: 'Edit Dewi Kasir' }).click()
  await page.getByLabel(/Profil akses \*/).selectOption('manual')
  await page.getByRole('button', { name: /Proses Refund/ }).click()
  await page.getByRole('button', { name: 'Simpan perubahan' }).click()
  const askAgain = page.getByRole('alertdialog')
  await askAgain.waitFor()
  check(/Proses Refund/.test(await askAgain.innerText()) && !/Batalkan Transaksi Shift Sendiri/.test(await askAgain.innerText()), 'the confirmation names only what is lost')
  await askAgain.getByRole('button', { name: 'Kembali' }).click()
  results.push({ step: 'manual-untick-asks' })
  return results
}

// ---- a stale order is reloaded before any refund can be sent -----------------------------------------------------------

const stockOrder = (refundedQty: number) => {
  const o = refundOrder(false)
  return { ...o, status: refundedQty > 0 ? 'partially_refunded' : 'completed', refundedAmount: refundedQty * 100000, items: [{ ...o.items[0], refundedQty }] }
}

export const staleRefundFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  let gone = false
  let tabletRefunded = 0
  let getCalls = 0
  let failGet = false
  let postStatus = 200
  let listed1 = false // the list itself already shows one unit refunded
  let savedLate = false // the timed-out refund is stored, but only a while after the answer was lost
  const posts: Array<{ items: Array<{ lineNo: number; quantity: number }> }> = []
  const tried: Array<{ clientRefundUuid: string }> = [] // every refund request, the timed-out ones too
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { paymentMethods: [{ id: 'cash', label: 'Tunai' }] } } })
    if (path.endsWith('/refund') && req.method() === 'POST') {
      tried.push(JSON.parse(req.postData() ?? '{}'))
      if (postStatus !== 200) { if (!savedLate) tabletRefunded = 1; return route.fulfill({ status: postStatus, json: { error: 'timeout' } }) } // saved, but the answer was lost
      posts.push(JSON.parse(req.postData() ?? '{}'))
      return route.fulfill({ json: { data: stockOrder(2) } })
    }
    if (/\/orders\/[^/]+$/.test(path) && req.method() === 'GET') {
      getCalls += 1
      if (failGet) return route.fulfill({ status: 500, json: { error: 'gagal' } })
      return route.fulfill({ json: { data: stockOrder(tabletRefunded) } })
    }
    if (path.endsWith('/orders')) {
      const rows = gone ? [] : [stockOrder(listed1 ? 1 : 0)]
      return route.fulfill({ json: { data: rows, meta: { total: rows.length, page: Number(url.searchParams.get('page') ?? 1), limit: Number(url.searchParams.get('limit') ?? 50) } } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await page.clock.install() // the 12 s reload is fast-forwarded below instead of waited for
  await openBackoffice(page)
  const open = async () => {
    await deepLink(page, '#/laporan/transaksi')
    await page.getByRole('button', { name: /INV-K-2001/ }).click()
    await page.getByRole('button', { name: 'Proses Refund' }).click()
    await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
    await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
    await page.locator('select').filter({ hasText: 'Pilih alasan' }).selectOption('rusak_cacat')
  }
  const available = () => page.getByTestId('refund-available').first().innerText()

  // 1) A tablet refunded one of the two units while the form was open and the order left the list: the form loads the
  // order again, says it changed, cuts the pick to the one unit left, keeps the reason, and sends one unit.
  await open()
  gone = true
  tabletRefunded = 1
  await page.clock.fastForward(13_000)
  await page.locator('#order-stale').waitFor({ timeout: 30_000 })
  await page.getByText(/Transaksi berubah/).waitFor()
  check(getCalls >= 1, 'the stale order was loaded again')
  check((await available()) === 'Tersedia 1 dari 2', `shows the new available quantity, got ${await available()}`)
  check((await page.getByLabel(/^Jumlah Parfum A/).innerText()) === '1', 'the pick was cut to the unit left')
  check((await page.locator('select').filter({ hasText: 'Pilih alasan' }).inputValue()) === 'rusak_cacat', 'the reason stays')
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByText(/Periksa jumlah yang tersedia, lalu lanjutkan lagi/).waitFor()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByTestId('order-detail').getByText(/Total direfund/).waitFor({ timeout: 30_000 })
  check(posts.length === 1 && posts[0].items[0].quantity === 1, `one refund of one unit, got ${JSON.stringify(posts)}`)
  results.push({ step: 'tablet-refunded-meanwhile' })

  // 2) The reload fails: no step towards a refund is allowed until "Coba lagi" works.
  gone = false; tabletRefunded = 0; failGet = true; posts.length = 0; getCalls = 0
  await open()
  gone = true
  await page.clock.fastForward(13_000)
  await page.getByRole('button', { name: 'Coba lagi' }).waitFor({ timeout: 30_000 })
  check(await page.getByRole('button', { name: 'Lanjut', exact: true }).isDisabled(), 'Lanjut is blocked while the order cannot be loaded')
  failGet = false
  await page.getByRole('button', { name: 'Coba lagi' }).click()
  await page.getByRole('button', { name: 'Coba lagi' }).waitFor({ state: 'detached' })
  check(await page.getByRole('button', { name: 'Lanjut', exact: true }).isEnabled(), 'Lanjut works again after the order loaded')
  results.push({ step: 'blocked-until-loaded' })

  // 3) The save times out after the server stored it: the order is loaded again before another try, and the text is true.
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  const before = getCalls
  const sentBefore = tried.length
  postStatus = 504
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/Data transaksi dimuat ulang/).waitFor()
  check(getCalls > before, 'the order was really loaded again after the timeout')
  await page.getByText('Tersedia 1 dari 2').waitFor()
  // The pick is dropped, not cut to the one unit left: pressing on without choosing again must not refund that unit too.
  check((await page.getByLabel(/^Jumlah Parfum A/).innerText()) === '0', 'the pick is dropped after an unknown result')
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByText('Pilih minimal satu item untuk di-refund').waitFor()
  check(tried.length === 1 + sentBefore, `only the timed-out request was sent, got ${tried.length - sentBefore}`)
  results.push({ step: 'timeout-drops-the-pick' })

  // 3b) The server stores the timed-out refund only after the reload: choosing the same two units again must not be
  // cut to the one unit left and sent as a new refund. Nothing is sent, and the pick has to be made again.
  gone = false; tabletRefunded = 0; postStatus = 504; savedLate = true
  await open()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  const late = tried.length
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/Data transaksi dimuat ulang/).waitFor()
  check(tried.length === late + 1, 'the refund was sent once')
  await page.getByText('Tersedia 2 dari 2').waitFor() // not stored yet
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  tabletRefunded = 1 // stored now
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByText('Tersedia 1 dari 2').waitFor()
  check((await page.getByLabel(/^Jumlah Parfum A/).innerText()) === '0', 'the pick is dropped when the late save shows up')
  check(tried.length === late + 1, 'no second refund was sent')
  results.push({ step: 'late-save-drops-the-pick' })

  // 3c) Still unknown and nothing stored: the same choice again is the same attempt, so it carries the same key.
  tabletRefunded = 0
  await open()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  const first = tried.length
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/Data transaksi dimuat ulang/).waitFor()
  await page.getByText('Tersedia 2 dari 2').waitFor()
  postStatus = 200
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/mungkin dari kiriman sebelumnya/).first().waitFor({ timeout: 30_000 })
  check(tried.length === first + 2 && tried[first].clientRefundUuid === tried[first + 1].clientRefundUuid, 'the repeated attempt keeps its key')
  results.push({ step: 'same-attempt-same-key' })

  // 3c') The form is closed and opened again while the first refund may still be saving, and now another reason is
  // chosen: the key is the same one, so the server can only record one of the two.
  tabletRefunded = 0; postStatus = 504; savedLate = true
  await open()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  const closed = tried.length
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/Data transaksi dimuat ulang/).waitFor()
  await page.getByRole('button', { name: 'Batal', exact: true }).last().click()
  await page.getByRole('button', { name: 'Proses Refund' }).click()
  await page.getByText(/Refund sebelumnya belum pasti tersimpan/).waitFor()
  await page.getByText('Belum ada refund tercatat.').waitFor()
  postStatus = 200
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.locator('select').filter({ hasText: 'Pilih alasan' }).selectOption({ index: 2 })
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByRole('heading', { name: 'Konfirmasi refund' }).waitFor()
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await page.getByText(/mungkin dari kiriman sebelumnya/).first().waitFor({ timeout: 30_000 })
  check(tried.length === closed + 2 && tried[closed].clientRefundUuid === tried[closed + 1].clientRefundUuid, 'the key survives closing the form')
  results.push({ step: 'reopened-form-keeps-the-key' })

  // 3c'') A tablet refund that arrives with the normal 12 s reload, while the row stays in the list: one unit still fits
  // the pick, but the person is told before anything is confirmed.
  tabletRefunded = 0; savedLate = false
  await deepLink(page, '#/laporan/transaksi')
  await page.getByRole('button', { name: /INV-K-2001/ }).click()
  await page.getByRole('button', { name: 'Proses Refund' }).click()
  await page.getByRole('button', { name: /^Tambah Parfum A/ }).click()
  await page.locator('select').filter({ hasText: 'Pilih alasan' }).selectOption('rusak_cacat')
  tabletRefunded = 1; listed1 = true
  await page.clock.fastForward(13_000)
  await page.getByText('Tersedia 1 dari 2').waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByText(/Periksa jumlah yang tersedia, lalu lanjutkan lagi/).waitFor()
  check((await page.getByRole('heading', { name: 'Konfirmasi refund' }).count()) === 0, 'a change that came by polling is reported first')
  listed1 = false
  results.push({ step: 'polled-change-is-reported' })

  // 3d) The list itself can be out of date (failed polls, a sleeping tab): the row still says two units, the server has
  // one left. Lanjut loads the order first, so the old quantity never reaches a confirmation.
  gone = false; tabletRefunded = 0; savedLate = false
  await open()
  tabletRefunded = 1
  const listed = tried.length
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await page.getByText('Tersedia 1 dari 2').waitFor()
  check((await page.getByRole('heading', { name: 'Konfirmasi refund' }).count()) === 0, 'no confirmation on an old quantity')
  check(tried.length === listed, 'nothing was sent from the old list copy')
  results.push({ step: 'old-list-copy-is-reloaded' })

  // 4) A different filter closes the panel (it is only reachable with Back/Forward while the panel is open).
  gone = false; tabletRefunded = 0; failGet = false; postStatus = 200
  await deepLink(page, '#/laporan/transaksi')
  await page.getByRole('button', { name: /INV-K-2001/ }).click()
  await page.getByTestId('order-detail').waitFor()
  await page.evaluate(() => { location.hash = '#/laporan/transaksi?status=refunded' })
  await page.getByTestId('order-detail').waitFor({ state: 'detached', timeout: 15_000 })
  results.push({ step: 'filter-change-closes' })
  return results
}
