import { describe, expect, it } from 'vitest'
import { errorLogFilters, exportLogRow, logTime } from './errorLogView'

const initial = { sumber: '', outlet: '', dari: '', sampai: '', hal: 1, per: 25 }
const outlet = '00000000-0000-4000-8f6b-000000000101'

describe('error log filters', () => {
  it('defaults to all retained logs without a browser-local date restriction', () => {
    expect(errorLogFilters(initial)).toMatchObject({ params: {}, page: 1, pageSize: 25, reversed: false })
  })

  it('keeps both edges of a WIB day for a source and outlet', () => {
    const filters = errorLogFilters({ ...initial, sumber: 'print', outlet, dari: '2026-01-01', sampai: '2026-01-01' })
    expect(filters.reversed).toBe(false)
    expect(filters.params).toEqual({
      source: 'print', outletId: outlet, from: '2025-12-31T17:00:00Z', to: '2026-01-01T23:59:59.999999+07:00',
    })
  })

  it('supports an open-ended range and flags a reversed range', () => {
    expect(errorLogFilters({ ...initial, dari: '2024-02-29' }).params).toEqual({ from: '2024-02-28T17:00:00Z' })
    expect(errorLogFilters({ ...initial, sampai: '2024-02-29' }).params).toEqual({ to: '2024-02-29T23:59:59.999999+07:00' })
    expect(errorLogFilters({ ...initial, dari: '2026-12-12', sampai: '2026-11-30' }).reversed).toBe(true)
  })

  it('does not send malformed URL filters or unsupported page sizes', () => {
    expect(errorLogFilters({
      sumber: 'unknown', outlet: 'invalid', dari: '2025-02-29', sampai: 'yesterday', hal: -7, per: 1000,
    })).toMatchObject({ params: {}, page: 1, pageSize: 25 })
  })
})

describe('error log display and export', () => {
  it('shows seconds in WIB even if the device was in a different timezone', () => {
    expect(logTime('2026-12-17T01:02:03+08:00')).toBe('17 Des 2026 00:02:03')
    expect(logTime(null)).toBe('—')
    expect(logTime('unknown')).toBe('unknown')
  })

  it('keeps original messages and IDs but excludes payload and breadcrumbs from the export', () => {
    expect(exportLogRow({
      id: '1', createdAt: '2026-12-16T16:59:59Z', outletId: outlet, userId: 'u1', source: 'sync',
      kind: 'order', message: 'Failed to fetch', payload: { ref: 'receipt' }, breadcrumbs: [],
    })).toEqual({
      Sumber: 'sync', Jenis: 'order', Pesan: 'Failed to fetch', Aksi: '', Outlet: outlet,
      Pengguna: 'u1', Perangkat: '', Versi: '', Waktu: '16 Des 2026 23:59:59',
    })
  })
})
