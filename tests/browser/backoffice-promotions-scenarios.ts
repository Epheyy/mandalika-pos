// Fase D2b: Promosi + Kode Diskon on server paging, URL filters, the D-79 status Switch (confirm on, undo off from a fresh
// read), the SlideOver editor with an untouched-save round trip, and visible errors. Synthetic API, no real backend.
import type { ScenarioPage } from './fixture'
import { openBackoffice, navTo, clickTab } from './fixture'

const BASE_ID = '00000000-0000-4000-8d2b-'
const idOf = (n: number, kind = 'a') => `${BASE_ID}${kind}${String(n).padStart(11, '0')}`
const OUTLET = idOf(1, 'e')
const GONE_OUTLET = idOf(9, 'e')
const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }

const day = (offset: number) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10)
const FILLERS = 25

type Row = Record<string, unknown> & {
  startDate?: string | null
  endDate?: string | null
  spinWheelConfig?: { bundlesPerSpin: number; prizes: { productId: string; variantSize: string }[] }
}
interface Call { method: string; path: string; query: Record<string, string>; body: Row; key?: string }
interface State {
  /** Catalogue the product pickers read (empty for the older flows). */
  products: Row[]
  promotions: Row[]
  codes: Row[]
  calls: Call[]
  failSave: boolean
  failDelete: boolean
  failBatch: boolean
  /** Statuses the next batch POSTs answer with before one succeeds (a 503 is an answer that may have landed). */
  batchFailures: number[]
  /** When set, a promotion PUT waits for it (a save that is still in flight). */
  holdSave: Promise<void> | null
}

const promo = (n: number, over: Row): Row => ({
  id: idOf(n, 'c'), description: null, type: 'percentage', value: 10, minPurchase: null, applicableProductIds: [], applicableVariantKeys: [],
  applicableVariantSizes: [], outletIds: [], combinable: false, combinableWith: [], activeFromHour: null, activeToHour: null, activeDays: [],
  isActive: true, startDate: null, endDate: null, codeOnly: false, bxgyConfig: null, tieredConfig: null, bundleConfig: null,
  createdAt: '2026-10-01T03:00:00Z', ...over,
})

const makeState = (): State => ({
  products: [],
  promotions: [
    promo(1, { name: 'Raya Aktif' }),
    promo(2, { name: 'Raya Terjadwal', startDate: day(1) }),
    promo(3, { name: 'Raya Berakhir', endDate: day(-1) }),
    promo(4, { name: 'Raya Nonaktif', isActive: false }),
    // every field set to something non-default: an untouched save must send all of it back
    promo(5, {
      name: 'Raya Lengkap', description: 'Semua kolom terisi', type: 'tiered', value: 0, minPurchase: null,
      applicableProductIds: [idOf(1, 'a')], applicableVariantKeys: [`${idOf(1, 'a')}::M`], applicableVariantSizes: ['M', 'L'],
      outletIds: [OUTLET, GONE_OUTLET], combinable: true, combinableWith: [idOf(1, 'c')], activeFromHour: '10:00', activeToHour: '18:00',
      activeDays: [1, 2], codeOnly: true, startDate: day(-3), endDate: day(30),
      tieredConfig: { tiers: [{ minSubtotal: 100000, kind: 'percentage', value: 5 }, { minSubtotal: 300000, kind: 'fixed', value: 40000 }] },
    }),
    ...Array.from({ length: FILLERS }, (_, i) => promo(10 + i, { name: `Filler ${String(i).padStart(2, '0')}` })),
  ],
  codes: [
    {
      id: idOf(1, 'd'), code: 'Raw-Mixed', promotionId: idOf(1, 'c'), type: 'fixed', value: 5000, minPurchase: 100000, usageLimit: null,
      perCustomerLimit: 2, customerId: idOf(1, 'f'), customerName: 'Synthetic Customer', usageCount: 3, isActive: true,
      startDate: null, endDate: null, combinable: true, createdAt: '2026-10-02T03:00:00Z',
    },
    {
      id: idOf(2, 'd'), code: 'HEMAT10', promotionId: null, type: 'percentage', value: 10, minPurchase: null, usageLimit: 50,
      perCustomerLimit: null, customerId: null, customerName: null, usageCount: 0, isActive: false, startDate: null, endDate: null,
      combinable: false, createdAt: '2026-10-03T03:00:00Z',
    },
  ],
  calls: [], failSave: false, failDelete: false, failBatch: false, batchFailures: [], holdSave: null,
})

/** The server's derived status over is_active / start_date / end_date, the WIB business day. */
const statusOf = (r: Row, today: string): string =>
  !r.isActive ? 'nonaktif' : r.endDate && r.endDate < today ? 'berakhir' : r.startDate && r.startDate > today ? 'terjadwal' : 'aktif'

function pageOf(all: Row[], query: Record<string, string>, textOf: (r: Row) => string) {
  const today = day(0)
  const q = (query.q ?? '').toLowerCase()
  const rows = all.filter((r) => (!q || textOf(r).toLowerCase().includes(q)) && (!query.type || r.type === query.type) && (!query.status || statusOf(r, today) === query.status))
  const page = Number(query.page) || 1
  const limit = Number(query.limit) || 50
  const slice = rows.slice((page - 1) * limit, page * limit)
  return { data: slice, meta: { total: slice.length === 0 && page > 1 ? 0 : rows.length, page, limit } }
}

async function mockApi(page: ScenarioPage, state: State) {
  // Deleting a row must not allow a later create to reuse a live record's ID.
  let nextId = 500
  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/v1', '')
    const query = Object.fromEntries(url.searchParams)
    const method = req.method()
    const body = method === 'GET' || method === 'DELETE' ? undefined : JSON.parse(req.postData() ?? '{}')
    state.calls.push({ method, path, query, body: body ?? {}, key: req.headers()['idempotency-key'] })
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path.startsWith('/auth/')) return json({ data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } })
    if (path === '/outlets') return json({ data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] })
    if (path === '/settings/app') return json({ data: { paymentMethods: [] } })
    if (path === '/products') return json({ data: state.products, meta: { total: state.products.length, page: Number(query.page) || 1, limit: Number(query.limit) || 50 } })
    for (const [base, list, textOf] of [
      ['/promotions', state.promotions, (r: Row) => `${r.name} ${r.description ?? ''}`],
      ['/discount-codes', state.codes, (r: Row) => `${r.code} ${r.customerName ?? ''}`],
    ] as const) {
      if (path === base && method === 'GET') return json('page' in query ? pageOf(list, query, textOf) : { data: list })
      if (path === base && method === 'POST') {
        const row = { ...body, id: idOf(nextId++, base === '/promotions' ? 'c' : 'd'), createdAt: new Date().toISOString() }
        list.unshift(row)
        return json({ data: row })
      }
      const one = new RegExp(`^${base}/([^/]+)$`).exec(path)
      if (one && method === 'PUT') {
        if (state.holdSave) await state.holdSave
        if (state.failSave) return json({ error: 'Nama sudah dipakai promosi lain' }, 422)
        const row = list.find((r) => r.id === one[1])
        if (!row) return json({ error: 'tidak ditemukan' }, 404)
        Object.assign(row, body)
        return json({ data: row })
      }
      if (one && method === 'DELETE') {
        if (state.failDelete) return json({ error: 'dipakai oleh kode diskon aktif; nonaktifkan saja' }, 409)
        list.splice(list.findIndex((r) => r.id === one[1]), 1)
        return json({ data: { ok: true } })
      }
    }
    if (path === '/discount-codes/batch' && method === 'POST') {
      if (state.failBatch) return json({ error: 'Awalan sudah dipakai kode lain' }, 422)
      const failure = state.batchFailures.shift()
      if (failure) return json({ error: 'Layanan sedang sibuk' }, failure)
      const made = Array.from({ length: Number(body.count) || 0 }, (_, i) => ({ id: idOf(900 + i, 'c'), code: `${body.prefix}${String(i).padStart(4, '0')}`, type: body.type, value: body.value, usageLimit: body.usageLimit ?? null }))
      return json({ data: made })
    }
    return json({ data: [], meta: { total: 0, page: 1, limit: 50 } })
  })
}

/** Text of the focused element (the button a keystroke would press). */
const focusedName = (page: ScenarioPage) =>
  page.evaluate(() => (document.activeElement?.closest('[role="alertdialog"]') ? (document.activeElement.textContent?.trim() ?? '') : '(outside the question)'))
const hashQuery = (page: ScenarioPage) => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] ?? '')))
const lastList = (calls: Call[], path: string) => [...calls].reverse().find((c) => c.method === 'GET' && c.path === path && 'page' in c.query && c.query.limit !== '1' && c.query.limit !== '200')
const puts = (state: State, path: string) => state.calls.filter((c) => c.method === 'PUT' && c.path.startsWith(path))
/** Poll a condition on the synthetic server (a write that lands after the click). */
async function until(page: ScenarioPage, cond: () => boolean, msg: string) {
  for (let i = 0; i < 100; i++) {
    if (cond()) return
    await page.waitForTimeout(50)
  }
  throw new Error(msg)
}
const rowOf = (page: ScenarioPage, name: string) => page.getByRole('row').filter({ hasText: name })

async function captureCsv(page: ScenarioPage, click: () => Promise<void>): Promise<string[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __d2bCsv: Promise<string>[] }
    w.__d2bCsv = []
    URL.createObjectURL = (b: Blob | MediaSource) => { w.__d2bCsv.push((b as Blob).text()); return 'blob:synthetic' }
    HTMLAnchorElement.prototype.click = function () {}
  })
  await click()
  await page.waitForFunction(() => (window as unknown as { __d2bCsv: unknown[] }).__d2bCsv.length > 0)
  const csv = (await page.evaluate(() => Promise.all((window as unknown as { __d2bCsv: Promise<string>[] }).__d2bCsv)))[0]
  return csv.split('\n').filter(Boolean)
}

async function listAndFilters(page: ScenarioPage, state: State, results: object[]) {
  await rowOf(page, 'Raya Aktif').waitFor()
  await page.getByText(`${5 + FILLERS} promosi`, { exact: true }).waitFor()
  const first = lastList(state.calls, '/promotions')!
  check(first.query.page === '1' && first.query.limit === '25' && !('q' in first.query) && !('status' in first.query) && !('type' in first.query), 'default request is page 1 of 25 with no filters')
  check((await page.locator('tbody tr').count()) === 25, 'one server page of 25 rows')
  // badges follow the WIB business day, like the server's filter
  for (const [name, badge] of [['Raya Aktif', 'Aktif'], ['Raya Terjadwal', 'Terjadwal'], ['Raya Berakhir', 'Berakhir'], ['Raya Nonaktif', 'Nonaktif']] as const) {
    await rowOf(page, name).getByText(badge, { exact: true }).waitFor()
  }
  results.push({ step: 'default-page-and-badges' })

  // a status select and a search are server parameters AND URL state; the page returns to 1
  await page.getByLabel('Status', { exact: true }).selectOption('terjadwal')
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('status') === 'terjadwal')
  await page.getByText('1 promosi', { exact: true }).waitFor()
  check(lastList(state.calls, '/promotions')!.query.status === 'terjadwal', 'status reaches the server')
  await page.getByLabel('Cari promosi').fill('Raya')
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('q') === 'Raya')
  check(lastList(state.calls, '/promotions')!.query.q === 'Raya', 'search reaches the server')
  results.push({ step: 'filters-in-url-and-request', query: await hashQuery(page) })

  // the filters survive a reload, and the export carries the same filters (one matching row)
  await page.reload()
  await page.getByText('1 promosi', { exact: true }).waitFor()
  check((await page.getByLabel('Cari promosi').inputValue()) === 'Raya', 'search text survives a reload')
  check((await page.getByLabel('Status', { exact: true }).inputValue()) === 'terjadwal', 'status select survives a reload')
  state.calls.length = 0
  const filtered = await captureCsv(page, async () => {
    await page.getByRole('button', { name: 'Unduh', exact: true }).click()
    await page.getByRole('button', { name: /CSV/ }).click()
  })
  check(filtered.length === 2 && filtered[1].includes('Raya Terjadwal'), `filtered export has the one matching row, got ${filtered.length - 1}`)
  check(state.calls.filter((c) => c.path === '/promotions' && c.query.limit === '200').every((c) => c.query.status === 'terjadwal' && c.query.q === 'Raya'), 'export carries the same filter')
  await page.getByRole('button', { name: /^Atur ulang filter/ }).click()
  await page.getByText(`${5 + FILLERS} promosi`, { exact: true }).waitFor()
  state.calls.length = 0
  const everything = await captureCsv(page, async () => {
    await page.getByRole('button', { name: 'Unduh', exact: true }).click()
    await page.getByRole('button', { name: /CSV/ }).click()
  })
  check(everything.length === 5 + FILLERS + 1, `unfiltered export has every promotion, got ${everything.length - 1}`)
  results.push({ step: 'reload-and-export', rows: [filtered.length - 1, everything.length - 1] })

  // paging is a URL change and a server request
  await page.getByRole('button', { name: /Berikutnya/ }).click()
  await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('hal') === '2')
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 5)
  check(lastList(state.calls, '/promotions')!.query.page === '2', 'page 2 is requested from the server')
  await page.getByRole('button', { name: /Sebelumnya/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 25)
  results.push({ step: 'paging' })
}

async function statusSwitch(page: ScenarioPage, state: State, results: object[]) {
  const confirm = page.getByRole('alertdialog')
  const aktif = state.promotions[0]
  // OFF saves at once, without a question
  state.calls.length = 0
  await rowOf(page, 'Raya Aktif').getByRole('switch', { name: 'Status Raya Aktif', exact: true }).click()
  await page.getByText('Promo Raya Aktif dinonaktifkan', { exact: true }).waitFor()
  check((await confirm.count()) === 0, 'turning off asks nothing')
  const off = puts(state, '/promotions/')
  check(off.length === 1 && off[0].body.isActive === false && off[0].body.name === 'Raya Aktif', 'OFF is one PUT with the status changed')
  // Somebody renames the promotion before "Urungkan": the undo must send the FRESH row, not the stale one
  aktif.name = 'Raya Aktif Baru'
  aktif.value = 25
  await page.getByRole('button', { name: 'Urungkan', exact: true }).click()
  await until(page, () => puts(state, '/promotions/').length === 2, 'the undo PUT never arrived')
  const undone = puts(state, '/promotions/')
  check(undone.length === 2 && undone[1].body.isActive === true, 'undo turns it back on')
  check(undone[1].body.name === 'Raya Aktif Baru' && undone[1].body.value === 25, 'undo sends the fresh row, not the stale copy')
  results.push({ step: 'off-saves-at-once-undo-is-fresh', undo: undone[1].body })

  // ON asks first; Batal writes nothing; Aktifkan writes once
  state.calls.length = 0
  const sw = rowOf(page, 'Raya Nonaktif').getByRole('switch', { name: 'Status Raya Nonaktif', exact: true })
  await sw.click()
  await confirm.getByText('Aktifkan promo Raya Nonaktif?', { exact: true }).waitFor()
  await confirm.getByText('Tablet memakainya setelah sinkron berikutnya.', { exact: true }).waitFor()
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  check(puts(state, '/promotions/').length === 0, 'Batal writes nothing')
  await sw.click()
  await confirm.getByRole('button', { name: 'Aktifkan', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  await until(page, () => puts(state, '/promotions/').length === 1, 'the activation PUT never arrived')
  await rowOf(page, 'Raya Nonaktif').getByText('Aktif', { exact: true }).waitFor()
  const on = puts(state, '/promotions/')
  check(on.length === 1 && on[0].body.isActive === true, 'confirming writes once, status on')
  results.push({ step: 'on-asks-first' })
}

async function roundTrip(page: ScenarioPage, state: State, results: object[]) {
  const stored = JSON.parse(JSON.stringify(state.promotions[4])) as Row
  const dialog = page.getByRole('dialog', { name: 'Ubah Promosi' })
  await page.getByRole('button', { name: 'Ubah Raya Lengkap', exact: true }).click()
  await dialog.waitFor()
  check((await hashQuery(page)).ubah === stored.id, '?ubah= holds the promotion id')
  await dialog.getByLabel('Nama Promosi *').waitFor()
  check((await dialog.getByRole('button', { name: 'Semua outlet', exact: true }).getAttribute('aria-pressed')) === 'false', 'a promotion with outlets is not "Semua outlet"')
  await dialog.getByRole('button', { name: 'Outlet tidak dikenal', exact: true }).waitFor()
  check((await dialog.getByText('Perubahan belum disimpan').count()) === 0, 'an untouched edit is not dirty')
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  check((await page.getByRole('alertdialog').count()) === 0, 'no question after a save')
  const sent = puts(state, `/promotions/${stored.id}`)
  check(sent.length === 1, 'one PUT')
  const body = sent[0].body
  for (const [key, value] of Object.entries(stored)) {
    if (key === 'id' || key === 'createdAt') continue
    const sentValue = body[key] ?? []
    check(JSON.stringify(body[key] ?? null) === JSON.stringify(value ?? null) || (Array.isArray(value) && value.length === 0 && Array.isArray(sentValue) && sentValue.length === 0) || (value === '' && !body[key]), `field ${key} came back unchanged: sent ${JSON.stringify(body[key])} stored ${JSON.stringify(value)}`)
  }
  check(JSON.stringify(body.outletIds) === JSON.stringify([OUTLET, GONE_OUTLET]), 'an outlet missing from the outlet list is kept')
  check(body.minPurchase === null, 'a null minimum stays null')
  results.push({ step: 'untouched-edit-round-trip', body })
}

async function visibleErrors(page: ScenarioPage, state: State, results: object[]) {
  const dialog = page.getByRole('dialog', { name: 'Ubah Promosi' })
  const confirm = page.getByRole('alertdialog')
  // the editor cannot be left while its save is in flight: the write would land anyway
  await page.getByRole('button', { name: 'Ubah Filler 00', exact: true }).click()
  await dialog.waitFor()
  await dialog.getByLabel('Nama Promosi *').fill('Filler 00 Baru')
  let release!: () => void
  state.holdSave = new Promise<void>((resolve) => { release = resolve })
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await until(page, () => puts(state, '/promotions/').length === 1, 'the held PUT never arrived')
  await page.keyboard.press('Escape')
  check((await confirm.count()) === 0, 'no question while a save is in flight')
  check(await dialog.isVisible(), 'the panel stays open while the save is in flight')
  check(await dialog.getByRole('button', { name: 'Batal', exact: true }).isDisabled(), 'Batal is off while the save is in flight')
  state.holdSave = null
  release()
  await dialog.waitFor({ state: 'detached' })
  await page.getByText('Filler 00 Baru', { exact: true }).waitFor()
  results.push({ step: 'no-close-while-saving' })

  // a refused save stays in the panel, with the server's words
  await page.getByRole('button', { name: 'Ubah Raya Terjadwal', exact: true }).click()
  await dialog.waitFor()
  await dialog.getByLabel('Nama Promosi *').fill('Raya Terjadwal Dua')
  await dialog.getByText('Perubahan belum disimpan').waitFor()
  state.failSave = true
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await dialog.getByRole('alert').filter({ hasText: 'Nama sudah dipakai promosi lain' }).waitFor()
  state.failSave = false
  await dialog.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.getByRole('button', { name: 'Buang perubahan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  results.push({ step: 'save-error-visible' })

  // a refused delete keeps the dialog and the reason
  state.failDelete = true
  await page.getByRole('button', { name: 'Hapus Raya Berakhir', exact: true }).click()
  await confirm.getByText('Hapus promosi "Raya Berakhir"?', { exact: true }).waitFor()
  await confirm.getByRole('button', { name: 'Hapus', exact: true }).click()
  await confirm.getByRole('alert').filter({ hasText: 'dipakai oleh kode diskon aktif' }).waitFor()
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  state.failDelete = false
  check(state.promotions.some((p) => p.name === 'Raya Berakhir'), 'the refused delete removed nothing')
  results.push({ step: 'delete-error-visible' })
}

/** D-79 follow-ups: Simpan asks only when it makes the item live, Batal sends nothing, and a duplicate arrives inactive. */
async function activationFromEditor(page: ScenarioPage, state: State, results: object[]) {
  const dialog = page.getByRole('dialog')
  const confirm = page.getByRole('alertdialog')
  const writes = () => state.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/promotions'))
  // a new promotion, active by default: Simpan asks; Batal leaves the editor open with the form, sends nothing
  await page.getByRole('button', { name: 'Tambah promosi', exact: true }).click()
  await dialog.getByLabel('Nama Promosi *').fill('Promo Baru Aktif')
  await dialog.getByLabel('Nilai Diskon (1% – 100%) *', { exact: true }).fill('10') // a plain percentage promotion needs a value > 0
  check((await dialog.getByRole('switch', { name: 'Promosi Aktif', exact: true }).getAttribute('aria-checked')) === 'true', 'a new promotion is active by default')
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await confirm.getByText('Aktifkan promo Promo Baru Aktif?', { exact: true }).waitFor()
  await confirm.getByText('Tablet memakainya setelah sinkron berikutnya.', { exact: true }).waitFor()
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  check(await dialog.isVisible() && (await dialog.getByLabel('Nama Promosi *').inputValue()) === 'Promo Baru Aktif', 'Batal keeps the editor open with the form intact')
  check(writes().length === 0, 'Batal sends nothing')
  // confirm: one POST
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await confirm.getByRole('button', { name: 'Aktifkan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await until(page, () => writes().length === 1, 'the create POST never arrived')
  check(writes()[0].method === 'POST' && writes()[0].body.isActive === true, 'confirming creates once, active')
  results.push({ step: 'editor-new-active-asks' })

  // an edit of an already-active promotion does not ask
  await page.getByRole('button', { name: 'Ubah Raya Aktif Baru', exact: true }).click()
  await dialog.getByLabel('Deskripsi').fill('Diubah dari editor')
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  check((await confirm.count()) === 0 && writes().length === 1, 'active to active saves without a question')

  // active to inactive does not ask (the Switch test above left Raya Nonaktif on)
  await page.getByRole('button', { name: 'Ubah Raya Nonaktif', exact: true }).click()
  await dialog.getByRole('switch', { name: 'Promosi Aktif', exact: true }).click()
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  check((await confirm.count()) === 0 && writes().length === 1 && writes()[0].body.isActive === false, 'saving inactive asks nothing')

  // inactive to active asks
  await page.getByRole('button', { name: 'Ubah Raya Nonaktif', exact: true }).click()
  await dialog.getByRole('switch', { name: 'Promosi Aktif', exact: true }).click()
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await confirm.getByText('Aktifkan promo Raya Nonaktif?', { exact: true }).waitFor()
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  check(writes().length === 0, 'inactive to active: Batal sends nothing')
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await confirm.getByRole('button', { name: 'Aktifkan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await until(page, () => writes().length === 1, 'the activation PUT never arrived')
  check(writes()[0].body.isActive === true, 'inactive to active sends it once, on')
  results.push({ step: 'editor-edit-asks-only-when-activating' })

  // Another user deleted the source after this page loaded. A fresh read must not lock all duplicate actions.
  state.calls.length = 0
  state.promotions = state.promotions.filter(p => p.name !== 'Raya Berakhir')
  await page.getByRole('button', { name: 'Duplikat Raya Berakhir', exact: true }).click()
  await page.getByText('Promosi tidak ditemukan. Mungkin sudah dihapus.', { exact: true }).waitFor()
  check(writes().length === 0, 'a missing source sends no duplicate POST')

  // Duplikat saves the copy inactive, with no question
  state.calls.length = 0
  await page.getByRole('button', { name: 'Duplikat Raya Lengkap', exact: true }).click()
  await until(page, () => writes().length === 1, 'the duplicate POST never arrived')
  check((await confirm.count()) === 0, 'a duplicate asks nothing')
  check(writes()[0].method === 'POST' && writes()[0].body.isActive === false && writes()[0].body.name === 'Raya Lengkap (Salinan)', 'a duplicate arrives inactive')
  results.push({ step: 'duplicate-arrives-inactive' })
}

async function codesTab(page: ScenarioPage, state: State, results: object[]) {
  await clickTab(page, 'codes')
  await page.waitForFunction(() => location.hash.startsWith('#/promosi/kode'))
  await rowOf(page, 'Raw-Mixed').waitFor()
  await rowOf(page, 'Raw-Mixed').getByText(/Tertaut: Raya Aktif Baru/).waitFor()
  await rowOf(page, 'Raw-Mixed').getByText('Khusus: Synthetic Customer').waitFor()
  await page.getByText('2 kode', { exact: true }).waitFor()
  results.push({ step: 'codes-list' })

  // an untouched edit keeps the code as stored (mixed case), the holder, the quota and the per-customer cap
  const dialog = page.getByRole('dialog', { name: 'Ubah Kode Diskon' })
  const stored = JSON.parse(JSON.stringify(state.codes[0])) as Row
  await page.getByRole('button', { name: 'Ubah Raw-Mixed', exact: true }).click()
  await dialog.waitFor()
  await dialog.getByText('Synthetic Customer', { exact: true }).waitFor()
  state.calls.length = 0
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  const body = puts(state, `/discount-codes/${stored.id}`)[0].body
  check(body.code === 'Raw-Mixed', 'the code is sent as stored, not upper-cased')
  check(body.usageLimit === null && body.perCustomerLimit === 2 && body.customerId === stored.customerId, 'quota, cap and holder unchanged')
  check(body.combinable === true && body.promotionId === stored.promotionId && body.minPurchase === 100000, 'combinable, link and minimum unchanged')
  check(!('customerName' in body), 'the holder name is not sent')
  results.push({ step: 'code-round-trip', body })

  // Buat Massal makes N active codes, so Generate asks first with the count (D-79); Batal keeps the panel as it was and
  // sends nothing; a double-clicked confirm sends one batch, the one asked about.
  // The batch panel is the kit Modal (a heading, no dialog role): scope by what is on screen with it open.
  const confirm = page.getByRole('alertdialog')
  const batchTitle = page.getByRole('heading', { name: 'Buat Kode Diskon Massal', exact: true })
  const generate = page.getByRole('button', { name: 'Generate', exact: true })
  const jumlah = page.getByLabel('Jumlah', { exact: true })
  const batches = () => state.calls.filter((c) => c.method === 'POST' && c.path === '/discount-codes/batch')
  await page.getByRole('button', { name: 'Buat Massal', exact: true }).click()
  await batchTitle.waitFor()
  await jumlah.fill('25')
  state.calls.length = 0
  await generate.click()
  await confirm.getByText('Buat 25 kode aktif?', { exact: true }).waitFor()
  await confirm.getByText('Tablet memakainya setelah sinkron berikutnya.', { exact: true }).waitFor()
  check((await focusedName(page)) === 'Batal', `the D-79 question starts on Batal, got ${await focusedName(page)}`)
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  check(await batchTitle.isVisible() && (await jumlah.inputValue()) === '25', 'Batal keeps the batch panel open with the form intact')
  check(batches().length === 0, 'Batal sends no batch')
  await generate.click()
  await confirm.getByRole('button', { name: 'Buat kode', exact: true }).waitFor()
  // The worst double click: the confirm, then Generate again in the same task, before "Membuat..." has rendered.
  // Chromium blocks a download that follows an await (no user gesture) once the page has already downloaded, so the
  // code-list CSV is read where the app hands it to the browser: the anchor click.
  await page.evaluate(() => {
    const w = window as unknown as { __csv: { name: string; text: string }[] }
    w.__csv = []
    const blobs = new Map<string, Blob>()
    const makeUrl = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = makeUrl(obj)
      if (obj instanceof Blob) blobs.set(url, obj)
      return url
    }
    const real = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.href)
      if (this.download && blob) void blob.text().then((text) => w.__csv.push({ name: this.download, text }))
      else real.call(this)
    }
  })
  await page.evaluate(() => {
    const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)
    button('Buat kode')?.click()
    button('Generate')?.click()
  })
  await batchTitle.waitFor({ state: 'detached' })
  check((await confirm.count()) === 0, 'a second click does not ask a second time')
  await page.waitForFunction(() => (window as unknown as { __csv: unknown[] }).__csv.length > 0)
  const csvFile = (await page.evaluate(() => (window as unknown as { __csv: { name: string; text: string }[] }).__csv))[0]
  check(csvFile.name.startsWith('kode-diskon-batch_') && csvFile.text.includes('Kode') && csvFile.text.trim().split(/\r\n|\n/).length === 26, `batch CSV ${csvFile.name}: ${csvFile.text.slice(0, 60)}`)
  await page.getByText('25 kode dibuat. Daftar kode sudah diunduh.', { exact: true }).waitFor()
  check(batches().length === 1, `a double click sends one batch, got ${batches().length}`)
  check(batches()[0].body.count === 25 && batches()[0].body.isActive === true, 'the batch sent is the one asked about: 25 codes, active')
  results.push({ step: 'batch-asks-with-count' })

  // a refused batch stays in its panel with the reason; asking again and answering Batal leaves the reason in place
  await page.getByRole('button', { name: 'Buat Massal', exact: true }).click()
  await batchTitle.waitFor()
  state.failBatch = true
  await generate.click()
  await confirm.getByRole('button', { name: 'Buat kode', exact: true }).click()
  const refused = page.getByRole('alert').filter({ hasText: 'Awalan sudah dipakai kode lain' })
  await refused.waitFor()
  check(await batchTitle.isVisible(), 'a refused batch keeps its panel open')
  await generate.click()
  await confirm.getByText('Buat 10 kode aktif?', { exact: true }).waitFor()
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  check(await refused.isVisible(), 'Batal on the question leaves the refusal visible')
  state.failBatch = false
  await page.getByRole('button', { name: 'Batal', exact: true }).click()
  await batchTitle.waitFor({ state: 'detached' })
  results.push({ step: 'batch-error-visible' })

  // Idempotency: a batch answered 503 may already exist, so the retry from the same panel carries the SAME key; a
  // reopened panel is a new batch with a new key. A success reports the count and downloads the code list.
  await page.getByRole('button', { name: 'Buat Massal', exact: true }).click()
  await batchTitle.waitFor()
  await jumlah.fill('3')
  state.calls.length = 0
  state.batchFailures = [503]
  await generate.click()
  await confirm.getByRole('button', { name: 'Buat kode', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'tekan Generate lagi' }).waitFor()
  check(await batchTitle.isVisible(), 'an answer of 503 keeps the panel open')
  // closing and reopening after an unclear answer keeps the form and the key: the batch may already exist
  await page.getByRole('button', { name: 'Batal', exact: true }).click()
  await batchTitle.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Buat Massal', exact: true }).click()
  await batchTitle.waitFor()
  check((await jumlah.inputValue()) === '3', 'a reopen after an unclear answer keeps the form')
  await generate.click()
  await confirm.getByRole('button', { name: 'Buat kode', exact: true }).click()
  await batchTitle.waitFor({ state: 'detached' })
  await page.getByText('3 kode dibuat. Daftar kode sudah diunduh.', { exact: true }).waitFor()
  check(batches().length === 2, `the failed and the retried attempt, got ${batches().length}`)
  const [first, retry] = batches().map((c) => c.key ?? '')
  check(first !== '' && first === retry, `the retry reuses the Idempotency-Key (${first} / ${retry})`)
  await page.getByRole('button', { name: 'Buat Massal', exact: true }).click()
  await batchTitle.waitFor()
  await jumlah.fill('3')
  await generate.click()
  await confirm.getByRole('button', { name: 'Buat kode', exact: true }).click()
  await batchTitle.waitFor({ state: 'detached' })
  const reopened = batches()[2]?.key ?? ''
  check(reopened !== '' && reopened !== first, `a panel reopened after a success sends a new key (${first} / ${reopened})`)
  results.push({ step: 'batch-idempotency-key' })

  // turning a code ON asks first, in the code's words
  await rowOf(page, 'HEMAT10').getByRole('switch', { name: 'Status HEMAT10', exact: true }).click()
  await confirm.getByText('Aktifkan kode HEMAT10?', { exact: true }).waitFor()
  check((await focusedName(page)) === 'Batal', `the list Switch question starts on Batal, got ${await focusedName(page)}`)
  await confirm.getByRole('button', { name: 'Batal', exact: true }).click()
  await confirm.waitFor({ state: 'detached' })
  results.push({ step: 'code-on-asks-first' })
}

export async function promotionsFlow(page: ScenarioPage) {
  const state = makeState()
  await mockApi(page, state)
  await openBackoffice(page)
  await navTo(page, 'promotions')
  const results: object[] = []
  await listAndFilters(page, state, results)
  await statusSwitch(page, state, results)
  await roundTrip(page, state, results)
  await visibleErrors(page, state, results)
  await activationFromEditor(page, state, results)
  await codesTab(page, state, results)
  return results
}

/** Spin Wheel jenis: no value or combinable switch, N defaults to 2, a prize is required, the save is one POST
 *  with combinable true, and the list switch off sends a PUT that still carries spinWheelConfig. */
export async function spinWheelPromoForm(page: ScenarioPage) {
  const state = makeState()
  const prizeProduct = idOf(1, 'a')
  state.products = [{ id: prizeProduct, name: 'Synthetic Tester', isActive: true, variants: [{ size: 'M', sku: 'TEST-M', price: 20000, stock: 50 }, { size: 'L', sku: 'TEST-L', price: 25000, stock: 50 }] }]
  await mockApi(page, state)
  await openBackoffice(page)
  await navTo(page, 'promotions')
  await rowOf(page, 'Raya Aktif').waitFor()
  const results: object[] = []
  const dialog = page.getByRole('dialog')
  const confirm = page.getByRole('alertdialog')
  const writes = () => state.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/promotions'))

  await page.getByRole('button', { name: 'Tambah promosi', exact: true }).click()
  await dialog.getByLabel('Nama Promosi *').fill('Spin Akhir Tahun')
  // positive control: a plain type shows the product-scope picker, so the locator below matches something
  const scopePicker = dialog.getByText('Varian Spesifik (opsional)', { exact: true })
  await scopePicker.waitFor()
  await dialog.getByRole('radio', { name: /Spin Wheel/ }).click()
  check((await scopePicker.count()) === 0, 'the product-scope picker is hidden for a spin promotion')
  check((await dialog.getByRole('radio', { name: /Spin Wheel/ }).getAttribute('aria-checked')) === 'true', 'Spin Wheel is picked')
  check((await dialog.getByLabel('Nilai Diskon (1% – 100%) *', { exact: true }).count()) === 0, 'no value field for a spin promotion')
  check((await dialog.getByRole('switch', { name: /Bisa dikombinasikan/ }).count()) === 0, 'no combinable switch for a spin promotion')
  check((await dialog.getByLabel('Bundel per putaran').inputValue()) === '2', 'Bundel per putaran starts at 2')
  results.push({ step: 'form-shape', bundlesPerSpin: 2 })

  state.calls.length = 0
  // the editor shows the problem at once and keeps Simpan off until a prize is picked
  await page.getByText('Pilih minimal 1 hadiah.').first().waitFor()
  check(await dialog.getByRole('button', { name: 'Simpan', exact: true }).isDisabled(), 'Simpan stays disabled with no prize')
  check(writes().length === 0, 'a spin promotion with no prize sends nothing')
  results.push({ step: 'no-prize-refused' })

  await dialog.getByRole('button', { name: /Synthetic Tester/ }).click() // opens the variant list
  await dialog.getByRole('checkbox', { name: 'M', exact: true }).check()
  await dialog.getByRole('button', { name: 'Simpan', exact: true }).click()
  await confirm.getByRole('button', { name: 'Aktifkan', exact: true }).click()
  await until(page, () => writes().some((c) => c.method === 'POST'), 'the spin promotion POST never arrived')
  const posts = writes().filter((c) => c.method === 'POST')
  check(posts.length === 1, `exactly one POST, got ${posts.length}`)
  const body = posts[0].body
  check(body.type === 'spin_wheel' && body.combinable === true, `type/combinable on the wire: ${body.type}/${body.combinable}`)
  check(body.spinWheelConfig?.bundlesPerSpin === 2 && body.spinWheelConfig.prizes.length === 1, `spinWheelConfig: ${JSON.stringify(body.spinWheelConfig)}`)
  check(body.spinWheelConfig?.prizes[0].productId === prizeProduct && body.spinWheelConfig.prizes[0].variantSize === 'M', 'the prize is the picked variant')
  results.push({ step: 'saved-once', body })

  state.calls.length = 0
  await rowOf(page, 'Spin Akhir Tahun').getByRole('switch', { name: 'Status Spin Akhir Tahun', exact: true }).click()
  await until(page, () => puts(state, '/promotions/').length === 1, 'the list switch PUT never arrived')
  const off = puts(state, '/promotions/')[0].body
  check(off.isActive === false && off.type === 'spin_wheel', 'the list switch turns the promotion off')
  check(off.spinWheelConfig?.bundlesPerSpin === 2 && off.spinWheelConfig.prizes.length === 1, `the PUT still carries spinWheelConfig: ${JSON.stringify(off.spinWheelConfig)}`)
  results.push({ step: 'switch-off-keeps-config', body: off })
  return results
}
