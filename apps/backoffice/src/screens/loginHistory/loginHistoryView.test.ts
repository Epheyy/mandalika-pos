import { describe, expect, it } from 'vitest'
import type { LoginEvent } from '@mandalika/api'
import {
  activeFilterLine, rangeLabel, appLabel, appVersionLabel, fmtLoginTime, loginFilterError, periodRange, reasonLabel, retentionNote, terminalLabel, uaSummary,
} from './loginHistoryView'

const ev = (over: Partial<LoginEvent> = {}): LoginEvent => ({
  id: 'e1', occurredAt: '2026-12-02T07:05:11Z', result: 'success', userName: 'Rey', email: 'rey@x.id',
  app: 'pos', terminalStatus: 'none', userAgent: '', ip: '36.1.2.3', ...over,
})

describe('reasonLabel', () => {
  it('labels every reason code', () => {
    expect(reasonLabel('wrong_password')).toBe('Password salah')
    expect(reasonLabel('unknown_email')).toBe('Email tidak terdaftar')
    expect(reasonLabel('rate_limited')).toBe('Terlalu banyak percobaan')
    expect(reasonLabel('account_locked')).toBe('Akun dikunci sementara')
    expect(reasonLabel('password_changed')).toBe('Password baru saja diubah')
    expect(reasonLabel('server_error')).toBe('Gangguan server')
  })
  it('is empty without a reason and shows an unknown code as it is', () => {
    expect(reasonLabel(null)).toBe('')
    expect(reasonLabel(undefined)).toBe('')
    expect(reasonLabel('new_code')).toBe('new_code')
  })
})

describe('appLabel', () => {
  it('labels every app code', () => {
    expect(appLabel('backoffice')).toBe('Backoffice')
    expect(appLabel('pos')).toBe('POS')
    expect(appLabel('other')).toBe('Lainnya')
  })
})

describe('terminalLabel', () => {
  it('shows outlet and terminal when verified', () => {
    expect(terminalLabel(ev({ terminalStatus: 'verified', outletName: 'BSD', terminalCode: 'BSD-02' }))).toBe('BSD / BSD-02')
  })
  it('says tidak terverifikasi when unverified and a dash when there is no terminal', () => {
    expect(terminalLabel(ev({ terminalStatus: 'unverified' }))).toBe('tidak terverifikasi')
    expect(terminalLabel(ev({ terminalStatus: 'none' }))).toBe('-')
  })
})

describe('uaSummary', () => {
  it('reads browser and OS', () => {
    expect(uaSummary('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')).toBe('Chrome · Windows')
  })
  it('reads the model of an Android WebView', () => {
    expect(uaSummary('Mozilla/5.0 (Linux; Android 13; SM-X205 Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Safari/537.36')).toBe('Android · SM-X205')
  })
  it('is a dash when empty and Lainnya when unreadable', () => {
    expect(uaSummary('')).toBe('-')
    expect(uaSummary('x'.repeat(256))).toBe('Lainnya')
  })
})

describe('fmtLoginTime', () => {
  it('shows the Jakarta time without the year', () => {
    expect(fmtLoginTime('2026-12-02T07:05:11Z')).toBe('02 Des 14:05:11 WIB')
  })
  it('keeps text it cannot read', () => {
    expect(fmtLoginTime('nope')).toBe('nope')
  })
})

describe('retentionNote', () => {
  it('uses the configured days', () => {
    expect(retentionNote(90)).toBe('Riwayat disimpan 90 hari.')
  })
  it('falls back to 180 days, never "undefined"', () => {
    expect(retentionNote(undefined)).toBe('Riwayat disimpan 180 hari.')
  })
})

describe('periodRange', () => {
  const now = new Date('2026-12-02T20:00:00Z') // 03 Des in Jakarta
  it('counts days in Jakarta', () => {
    expect(periodRange('hari-ini', '', '', now)).toEqual({ from: '2026-12-03', to: '2026-12-03' })
    expect(periodRange('7-hari', '', '', now)).toEqual({ from: '2026-11-27', to: '2026-12-03' })
    expect(periodRange('30-hari', '', '', now)).toEqual({ from: '2026-11-04', to: '2026-12-03' })
  })
  it('takes the picked days for Pilih sendiri and falls back on junk', () => {
    expect(periodRange('sendiri', '2026-11-01', '2026-11-10', now)).toEqual({ from: '2026-11-01', to: '2026-11-10' })
    expect(periodRange('sendiri', 'junk', '', now)).toEqual({ from: '2026-11-27', to: '2026-12-03' })
  })
  it('treats an unknown period as the default', () => {
    expect(periodRange('zzz', '', '', now)).toEqual({ from: '2026-11-27', to: '2026-12-03' })
  })
})

describe('appVersionLabel', () => {
  it('shows the version and the APK code of a POS sign-in', () => {
    expect(appVersionLabel(ev({ appVersion: '2.29.0', nativeVersionCode: 14 }))).toBe('2.29.0 · APK 14')
  })
  it('words the built-in bundle', () => {
    expect(appVersionLabel(ev({ appVersion: 'builtin', nativeVersionCode: 14 }))).toBe('Bawaan APK · APK 14')
  })
  it('shows whichever half is known', () => {
    expect(appVersionLabel(ev({ appVersion: '2.29.0' }))).toBe('2.29.0')
    expect(appVersionLabel(ev({ nativeVersionCode: 14 }))).toBe('APK 14')
  })
  it('says unknown for a POS sign-in that reported nothing', () => {
    expect(appVersionLabel(ev({ appVersion: null, nativeVersionCode: null }))).toBe('Tidak diketahui')
    expect(appVersionLabel(ev())).toBe('Tidak diketahui')
  })
  it('is a dash outside the POS', () => {
    expect(appVersionLabel(ev({ app: 'backoffice' }))).toBe('—')
    expect(appVersionLabel(ev({ app: 'other', appVersion: '2.29.0' }))).toBe('—')
  })
})

describe('activeFilterLine', () => {
  const base = { period: '7-hari', from: '2026-12-01', to: '2026-12-07' }
  it('is empty when nothing differs from the default', () => {
    expect(activeFilterLine(base)).toBe('')
  })
  it('names a preset period by its option label', () => {
    expect(activeFilterLine({ ...base, period: '30-hari' })).toBe('Filter aktif: 30 hari terakhir')
    expect(activeFilterLine({ ...base, period: 'hari-ini' })).toBe('Filter aktif: Hari ini')
  })
  it('reads a single filter alone', () => {
    expect(activeFilterLine({ ...base, resultLabel: 'Gagal' })).toBe('Filter aktif: Gagal')
  })
  it('lists each active filter in a fixed order', () => {
    expect(activeFilterLine({ ...base, period: 'sendiri', outletName: 'BSD', resultLabel: 'Gagal', appLabel: 'POS', search: 'rey' }))
      .toBe('Filter aktif: Outlet BSD · Gagal · Aplikasi POS · cari "rey" · 1–7 Des 2026')
  })
})

describe('rangeLabel', () => {
  it('formats a range in one month, across months, across years and a single day', () => {
    expect(rangeLabel('2026-12-01', '2026-12-07')).toBe('1–7 Des 2026')
    expect(rangeLabel('2026-11-28', '2026-12-03')).toBe('28 Nov – 3 Des 2026')
    expect(rangeLabel('2025-12-31', '2026-01-02')).toBe('31 Des 2025 – 2 Jan 2026')
    expect(rangeLabel('2026-12-05', '2026-12-05')).toBe('5 Des 2026')
  })
})

describe('loginFilterError', () => {
  it('allows a single day and rejects reversed dates', () => {
    expect(loginFilterError('2026-12-17', '2026-12-17', '', false)).toBeNull()
    expect(loginFilterError('2026-12-17', '2026-12-16', '', false)).toMatch(/Tanggal akhir/)
  })
  it('uses the API limit of 100 code points instead of UTF-16 units', () => {
    expect(loginFilterError('2026-12-01', '2026-12-17', '𐐀'.repeat(100), false)).toBeNull()
    expect(loginFilterError('2026-12-01', '2026-12-17', '𐐀'.repeat(101), false)).toMatch(/100 karakter/)
  })
  it('warns on a shared link outside the viewer’s outlet coverage', () => {
    expect(loginFilterError('2026-12-01', '2026-12-17', '', true)).toMatch(/di luar cakupan/)
  })
})
