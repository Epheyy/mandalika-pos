import { describe, it, expect } from 'vitest'
import type { PosDevice, PosDeviceSummary } from '@mandalika/api'
import { agoText, appVersionText, deviceExplanation, groupDevices, statusLabel, summaryLines } from './tabletPosView'

const device = (over: Partial<PosDevice> = {}): PosDevice => ({
  deviceId: 'd1', outletId: 'o1', outletName: 'Outlet Satu', code: 'T1', appVersion: '2.29.0', nativeVersionCode: 14,
  lastSeenAt: null, versionSeenAt: null, status: 'up_to_date', latestVersion: '2.29.0', active: true, lastUserName: null,
  ...over,
})

describe('statusLabel', () => {
  it('names the latest version for a tablet that is behind', () => {
    expect(statusLabel(device({ status: 'behind', latestVersion: '2.29.0' }))).toBe('Tertinggal (terbaru 2.29.0)')
  })
  it('labels the other statuses', () => {
    expect(statusLabel(device({ status: 'up_to_date' }))).toBe('Terbaru')
    expect(statusLabel(device({ status: 'needs_apk' }))).toBe('Perlu APK baru')
    expect(statusLabel(device({ status: 'unreported' }))).toBe('Belum dilaporkan')
  })
  it('reads Tidak aktif for an inactive tablet whatever the status', () => {
    expect(statusLabel(device({ active: false, status: 'behind' }))).toBe('Tidak aktif')
    expect(statusLabel(device({ active: false, status: 'up_to_date' }))).toBe('Tidak aktif')
  })
})

describe('appVersionText', () => {
  it('maps builtin and null', () => {
    expect(appVersionText('builtin')).toBe('Bawaan APK')
    expect(appVersionText(null)).toBe('—')
    expect(appVersionText(undefined)).toBe('—')
    expect(appVersionText('2.29.0')).toBe('2.29.0')
  })
})

describe('summaryLines', () => {
  const r14 = { nativeVersionCode: 14, version: '2.29.0' }
  const r13 = { nativeVersionCode: 13, version: '2.27.1' }
  const s = (releases: PosDeviceSummary['releases']): PosDeviceSummary => ({ releases, activeCount: 6, upToDateCount: 5 })
  it('joins the single release and the count on one line', () => {
    expect(summaryLines(s([r14]))).toEqual(['Versi terbaru (APK 14): 2.29.0 · 5 dari 6 tablet aktif sudah terbaru'])
  })
  it('gives each release its own line, then the count', () => {
    expect(summaryLines(s([r14, r13]))).toEqual([
      'Versi terbaru (APK 14): 2.29.0',
      'Versi terbaru (APK 13): 2.27.1',
      '5 dari 6 tablet aktif sudah terbaru',
    ])
  })
  it('gives only the count with no release', () => {
    expect(summaryLines(s([]))).toEqual(['5 dari 6 tablet aktif sudah terbaru'])
  })
})

describe('agoText', () => {
  const now = new Date('2026-12-05T12:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  it('counts minutes, hours and days', () => {
    expect(agoText(ago(3 * 60_000), now)).toBe('3 menit lalu')
    expect(agoText(ago(2 * 3_600_000), now)).toBe('2 jam lalu')
    expect(agoText(ago(3 * 86_400_000), now)).toBe('3 hari lalu')
  })
  it('says baru saja under a minute and a dash for nothing', () => {
    expect(agoText(ago(20_000), now)).toBe('baru saja')
    expect(agoText(null, now)).toBe('—')
    expect(agoText(undefined, now)).toBe('—')
  })
})

describe('tablet status filters', () => {
  it('keeps server order and never includes an inactive tablet in an active status', () => {
    const devices = [
      device({ code: 'C', status: 'behind' }), device({ code: 'A', status: 'behind' }),
      device({ code: 'B', status: 'unreported' }), device({ code: 'D', status: 'behind', active: false }),
      device({ code: 'E', active: false }),
    ]
    const groups = groupDevices(devices)
    expect(groups.all).toEqual(devices)
    expect(groups.behind.map(d => d.code)).toEqual(['C', 'A'])
    expect(groups.inactive.map(d => d.code)).toEqual(['D', 'E'])
    expect(groups.unreported).toHaveLength(1)
    expect(groups.up_to_date).toHaveLength(0)
    expect(groups.needs_apk).toHaveLength(0)
  })

  it('distinguishes stored reports, missing versions and inactive devices', () => {
    const unreported = device({ status: 'unreported', appVersion: null, nativeVersionCode: null })
    expect(deviceExplanation(unreported)).toContain('belum melaporkan')
    expect(deviceExplanation({ ...unreported, nativeVersionCode: 14 })).toContain('laporan sebelumnya')
    expect(deviceExplanation({ ...unreported, active: false })).toContain('7 hari')
  })
})
