import { describe, expect, it } from 'vitest'
import type { ListResult, LoginEvent } from '@mandalika/api'
import { buildCSV } from '../../lib/csvUtils'
import { exportFilters, loadForExport, toExportRows } from './exportLoginHistory'

const ev = (i: number, over: Partial<LoginEvent> = {}): LoginEvent => ({
  id: `e${i}`, occurredAt: '2026-12-02T07:05:11Z', result: 'success', userName: 'Rey', email: 'rey@x.id',
  app: 'pos', terminalStatus: 'none', userAgent: '', ip: '36.1.2.3', ...over,
})

describe('toExportRows', () => {
  it('keeps the column order', () => {
    const [row] = toExportRows([ev(1, {
      result: 'failure', reason: 'wrong_password', outletName: 'BSD', terminalCode: 'BSD-02', terminalStatus: 'verified',
      userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-X205 Build/TP1A; wv) AppleWebKit/537.36 Chrome/126.0.0.0',
      appVersion: '2.29.0', nativeVersionCode: 14,
    })])
    expect(Object.keys(row)).toEqual(['Waktu (WIB)', 'Akun', 'Email', 'Hasil', 'Alasan', 'Aplikasi', 'Outlet', 'Terminal', 'Perangkat', 'Versi aplikasi', 'IP'])
    expect(row).toMatchObject({
      'Waktu (WIB)': '2026-12-02 14:05:11', Akun: 'Rey', Email: 'rey@x.id', Hasil: 'Gagal', Alasan: 'Password salah',
      Aplikasi: 'POS', Outlet: 'BSD', Terminal: 'BSD-02', Perangkat: 'Android · SM-X205', 'Versi aplikasi': '2.29.0 · APK 14', IP: '36.1.2.3',
    })
  })
  it('writes the time year-first in Jakarta so it sorts and crosses New Year', () => {
    const [row] = toExportRows([ev(1, { occurredAt: '2026-12-31T17:30:00Z' })])
    expect(row['Waktu (WIB)']).toBe('2027-01-01 00:30:00')
  })
  it('says Berhasil with an empty reason', () => {
    const [row] = toExportRows([ev(1)])
    expect(row.Hasil).toBe('Berhasil')
    expect(row.Alasan).toBe('')
  })
  it('neutralises a formula-looking cell through the CSV escaping', () => {
    const csv = buildCSV(toExportRows([ev(1, { userName: '=cmd|x' })]))
    expect(csv).toContain("'=cmd|x")
  })
})

function fakeLister(total: number) {
  const calls: Array<[number, number]> = []
  const list = async (page: number, limit: number): Promise<ListResult<LoginEvent>> => {
    calls.push([page, limit])
    const from = (page - 1) * limit
    const data = Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => ev(from + i))
    return { data, meta: { total, page, limit } }
  }
  return { list, calls }
}

describe('loadForExport', () => {
  it('stops at the cap and says so', async () => {
    const { list, calls } = fakeLister(10_250)
    const out = await loadForExport(list)
    expect(out.rows).toHaveLength(10_000)
    expect(out.capped).toBe(true)
    expect(calls).toHaveLength(50)
    expect(calls.every(([, limit]) => limit === 200)).toBe(true)
  })
  it('stops at the last page when under the cap', async () => {
    const { list, calls } = fakeLister(430)
    const out = await loadForExport(list)
    expect(out.rows).toHaveLength(430)
    expect(out.capped).toBe(false)
    expect(calls).toHaveLength(3)
  })
  it('rejects missing rows instead of polling an empty page forever', async () => {
    const { list } = fakeLister(201)
    await expect(loadForExport(async (page, limit) => {
      const response = await list(page, limit)
      return page === 2 ? { ...response, data: [] } : response
    })).rejects.toThrow(/tidak lengkap/)
  })
  it('rejects changes to the total across pages', async () => {
    await expect(loadForExport((page, limit) => fakeLister(200 + page).list(page, limit))).rejects.toThrow(/berubah/)
  })
  it('rejects a repeated event in another page', async () => {
    const { list } = fakeLister(201)
    await expect(loadForExport(async (page, limit) => {
      const response = await list(page, limit)
      return page === 2 ? { ...response, data: [ev(1)] } : response
    })).rejects.toThrow(/tidak konsisten/)
  })
  it('is not capped when the total equals the cap', async () => {
    const out = await loadForExport(fakeLister(400).list, 400)
    expect(out.rows).toHaveLength(400)
    expect(out.capped).toBe(false)
  })
})

describe('exportFilters', () => {
  it('pins `to` to the instant of the click so arriving rows cannot shift pages', () => {
    const out = exportFilters({ from: '2026-12-01', to: '2026-12-02', result: 'failure' }, new Date('2026-12-02T07:05:11Z'))
    expect(out.to).toBe('2026-12-02T07:05:11.000Z')
    expect(out.from).toBe('2026-12-01')
    expect(out.result).toBe('failure')
  })
  it('leaves a range that ended on a past day alone', () => {
    const f = { from: '2026-11-01', to: '2026-11-30' }
    expect(exportFilters(f, new Date('2026-12-02T07:05:11Z'))).toEqual(f)
  })
})
