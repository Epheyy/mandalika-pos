// Riwayat Login (Sistem): two rows render with their labels, Hasil "Gagal" reaches the API as result=failure,
// Unduh CSV saves a file whose header row is the export column order, and the notes sit under the table
// (synthetic API, no real backend).
import type { ScenarioPage } from './fixture'
import { deepLink, openBackoffice } from './fixture'
import { BO_SHOT_VIEWPORTS, captureShot } from './shots'

const OUTLET = '00000000-0000-4000-8f6c-0000000000a1'
const EXPORT_HEADER = 'Waktu (WIB),Akun,Email,Hasil,Alasan,Aplikasi,Outlet,Terminal,Perangkat,Versi aplikasi,IP'

const EVENTS = [
  {
    id: '00000000-0000-4000-8f6c-000000000101', occurredAt: '2026-12-02T07:05:11Z', result: 'success', userId: 'u1',
    userName: 'Rey SPV', email: 'rey@example.test', app: 'pos', outletId: OUTLET, outletName: 'MV Outlet',
    terminalCode: 'MV-02', terminalStatus: 'verified', ip: '36.1.2.3',
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-X205 Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Safari/537.36',
  },
  {
    id: '00000000-0000-4000-8f6c-000000000102', occurredAt: '2026-12-02T07:04:50Z', result: 'failure', reason: 'wrong_password',
    userName: '', email: 'rey@example.test', app: 'pos', terminalStatus: 'unverified', ip: '36.1.2.4',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  },
]

export const loginHistoryFlow = async (page: ScenarioPage) => {
  const results: object[] = []
  const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg) }
  const user = { id: 'synthetic-admin', displayName: 'MV Admin', role: 'admin', outletId: null, permissions: [] }
  const listCalls: URLSearchParams[] = []

  await page.unrouteAll({ behavior: 'wait' })
  await page.route('http://127.0.0.1:59999/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/auth/')) return route.fulfill({ json: { data: { access: 'SYNTHETIC-NON-TOKEN', refresh: 'SYNTHETIC-NON-TOKEN', user } } })
    if (path.endsWith('/outlets')) return route.fulfill({ json: { data: [{ id: OUTLET, name: 'MV Outlet', isActive: true, timezone: 'Asia/Jakarta' }] } })
    if (path.endsWith('/settings/app')) return route.fulfill({ json: { data: { loginHistoryDays: 90 } } })
    if (path.endsWith('/login-events')) {
      listCalls.push(url.searchParams)
      const q = url.searchParams
      const data = q.get('result') === 'failure' ? [EVENTS[1]] : EVENTS
      return route.fulfill({ json: { data, meta: { total: data.length, page: Number(q.get('page') ?? 1), limit: Number(q.get('limit') ?? 50) } } })
    }
    return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50 } } })
  })
  await openBackoffice(page)
  await deepLink(page, '#/riwayat-login')

  await page.getByRole('heading', { name: 'Riwayat Login', exact: true }).waitFor()
  const okRow = page.getByRole('row', { name: /Rey SPV/ })
  await okRow.waitFor()
  await okRow.getByText('Berhasil', { exact: true }).waitFor()
  await okRow.getByText('MV Outlet / MV-02').waitFor()
  await okRow.getByText('Android · SM-X205').waitFor()
  await okRow.getByText('02 Des 14:05:11 WIB').waitFor()
  const failRow = page.getByRole('row', { name: /36\.1\.2\.4/ })
  await failRow.getByText('Gagal - Password salah').waitFor()
  await failRow.getByText('tidak terverifikasi').waitFor()
  await failRow.getByText('Chrome · Windows').waitFor()
  await failRow.getByRole('button', { name: 'rey@example.test' }).click()
  const detail = page.getByRole('dialog', { name: 'Detail percobaan masuk' })
  await detail.getByText('Gagal - Password salah').waitFor()
  await detail.getByText('36.1.2.4', { exact: true }).waitFor()
  await detail.getByText(/tidak dapat memverifikasi terminal/).waitFor()
  await detail.getByRole('button', { name: 'Tutup detail' }).click()
  await detail.waitFor({ state: 'detached' })
  check(await page.getByLabel('Outlet', { exact: true }).count() === 0, 'single-outlet users must not see the Outlet filter')
  const first = listCalls[0]
  check(!!first && !!first.get('from') && !!first.get('to') && !first.get('result'), `first query ${first?.toString()}`)
  await page.getByText('Riwayat disimpan 90 hari.', { exact: true }).waitFor()
  await page.getByText(/Membuka kembali aplikasi dengan sesi tersimpan/).waitFor()
  if (process.env.A34C_RUN_DIR) await captureShot(page, 'riwayat-login', BO_SHOT_VIEWPORTS)
  results.push({ step: 'rows-and-labels', query: first?.toString() })

  await page.getByLabel('Hasil', { exact: true }).selectOption('failure')
  await okRow.waitFor({ state: 'detached' })
  check(listCalls.some((q) => q.get('result') === 'failure'), 'result=failure not sent')
  results.push({ step: 'result-filter' })
  await page.getByLabel('Hasil', { exact: true }).selectOption('')
  await okRow.waitFor()
  results.push({ step: 'filter-cleared' })

  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Unduh CSV' }).click()
  const download = await waiting
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream()) as AsyncIterable<Buffer>) chunks.push(chunk)
  const saved = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')
  check(download.suggestedFilename().startsWith('riwayat-login_'), `file name ${download.suggestedFilename()}`)
  check(saved.split('\r\n')[0] === EXPORT_HEADER, `csv header ${saved.split('\r\n')[0]}`)
  check(saved.includes('Gagal,Password salah'), 'csv failure row')
  check(saved.includes('2026-12-02 14:05:11'), 'csv time is year-first WIB')
  check(listCalls.some((q) => q.get('limit') === '200'), 'export pages at limit=200')
  results.push({ step: 'csv', file: download.suggestedFilename() })
  return results
}
