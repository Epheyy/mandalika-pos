import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PosDevice, PosDeviceList } from '@mandalika/api'

const m = vi.hoisted(() => ({
  outlet: 'o1' as string | null,
  list: undefined as unknown,
  error: null as string | null,
  deps: [] as unknown[][],
}))

vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: (_f: unknown, deps: unknown[]) => {
    m.deps.push(deps)
    return { data: m.list, error: m.error, loading: false, refetch: async () => {} }
  },
}))
vi.mock('../../outlet', () => ({
  useActiveOutletId: () => m.outlet,
  useOptionalOutlet: () => ({ activeOutletId: m.outlet, activeOutletName: 'Outlet Satu' }),
}))
vi.mock('../../api', () => ({ api: { listPosDevices: async () => m.list } }))

import { TabletPosSection } from './TabletPosSection'

const dev = (over: Partial<PosDevice>): PosDevice => ({
  deviceId: 'd1', outletId: 'o1', outletName: 'Outlet Satu', code: 'T1', appVersion: '2.27.1', nativeVersionCode: 13,
  lastSeenAt: null, versionSeenAt: null, status: 'behind', latestVersion: '2.29.0', active: true, lastUserName: 'Rey',
  ...over,
})
const list = (devices: PosDevice[]): PosDeviceList => ({
  summary: { releases: [{ nativeVersionCode: 14, version: '2.29.0' }], activeCount: 1, upToDateCount: 0 },
  devices,
})

beforeEach(() => {
  m.outlet = 'o1'
  m.error = null
  m.deps = []
  m.list = list([dev({}), dev({ deviceId: 'd2', code: 'OLD', active: false, appVersion: null, lastUserName: null })])
})

describe('TabletPosSection', () => {
  it('renders the columns in order', () => {
    const html = renderToStaticMarkup(<TabletPosSection />)
    const heads = ['Outlet', 'Terminal', 'Versi aplikasi', 'APK', 'Terakhir terhubung', 'Status', 'Terakhir masuk']
    const at = heads.map((h) => html.indexOf(`>${h}<`))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain('Cakupan: Outlet Satu · mengikuti pilihan di header')
    expect(html).toContain('Tertinggal (terbaru 2.29.0)')
  })

  it('keeps the server order', () => {
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html.indexOf('>T1<')).toBeLessThan(html.indexOf('>OLD<'))
  })

  it('inactive rows are muted', () => {
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html.match(/data-inactive="true"/g)).toHaveLength(7)
    expect(html).toMatch(/data-inactive="true" class="text-ink-700">OLD</)
    expect(html).not.toMatch(/data-inactive="true"[^>]*>T1</)
  })

  it('mutes only the version and APK cells of an active unreported row that keeps a stored version', () => {
    m.list = list([dev({ status: 'unreported', appVersion: '2.1', nativeVersionCode: 12 })])
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html.match(/data-inactive="true"/g)).toHaveLength(2)
    expect(html).toMatch(/data-inactive="true" class="text-ink-700">2\.1</)
    expect(html).toMatch(/data-inactive="true" class="text-ink-700">12</)
    expect(html).not.toMatch(/data-inactive="true"[^>]*>T1</)
  })

  it('does not mute an unreported row that has no stored version', () => {
    m.list = list([dev({ status: 'unreported', appVersion: null, nativeVersionCode: null })])
    expect(renderToStaticMarkup(<TabletPosSection />)).not.toContain('data-inactive')
  })

  it('refetches when the header outlet changes', () => {
    renderToStaticMarkup(<TabletPosSection />)
    m.outlet = 'o2'
    renderToStaticMarkup(<TabletPosSection />)
    expect(m.deps[0]).toEqual(['o1'])
    expect(m.deps[1]).toEqual(['o2'])
  })

  it('shows a load error inline', () => {
    m.list = undefined
    m.error = 'boom'
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html).toContain('boom')
    expect(html).toContain('role="alert"')
  })

  it('distinguishes a failed refresh from the initial load and keeps the last list visible', () => {
    m.error = 'Koneksi terputus'
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html).toContain('Daftar masih menampilkan data terakhir.')
    expect(html).toContain('>T1<')
    expect(html).toContain('Coba lagi')
  })

  it('marks an old version explicitly without dimming its contrast', () => {
    m.list = list([dev({ status: 'unreported' })])
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html).toContain('Data lama')
    expect(html).not.toContain('opacity-60')
  })

  it('has no Simpan button and no inputs', () => {
    const html = renderToStaticMarkup(<TabletPosSection />)
    expect(html).not.toContain('Simpan')
    expect(html).not.toMatch(/<(input|textarea|select)\b/)
  })
})
