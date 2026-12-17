import { describe, expect, it } from 'vitest'
import { fmtLookupTime, lookupCount, lookupFilters, lookupValue } from './lookupView'

const defaults = { pengguna: '', outlet: '', dari: '', sampai: '', hal: 1, per: 25 }

describe('lookup filters', () => {
  it('leaves the default history unbounded and paged', () => {
    expect(lookupFilters(defaults)).toMatchObject({ params: {}, reversed: false, pageSize: 25, page: 1 })
  })

  it('sends identifiers and inclusive WIB dates without converting midnight to UTC', () => {
    const userId = '00000000-0000-4000-8f6b-000000000057'
    const outletId = '00000000-0000-4000-8f6b-000000000101'
    const day = '2026-12-16'
    const result = lookupFilters({ ...defaults, pengguna: userId.toUpperCase(), outlet: outletId, dari: day, sampai: day, hal: 3, per: 50 })
    expect(result.params).toEqual({ userId, outletId, from: day, to: day })
    expect(result).toMatchObject({ reversed: false, page: 3, pageSize: 50 })
  })

  it('allows an open bound and flags reversed dates', () => {
    expect(lookupFilters({ ...defaults, sampai: '2024-02-29' }).params).toEqual({ to: '2024-02-29' })
    expect(lookupFilters({ ...defaults, dari: '2026-12-17', sampai: '2026-12-16' }).reversed).toBe(true)
  })

  it('does not forward invalid ids, dates or paging from a shared link', () => {
    expect(lookupFilters({ pengguna: 'missing', outlet: 'bad', dari: '2026-02-29', sampai: 'yesterday', hal: -1, per: 17 }))
      .toMatchObject({ params: {}, page: 1, pageSize: 25 })
  })
})

describe('lookup log values', () => {
  it('keeps at most the last four phone digits, including leading zeros', () => {
    expect(lookupValue({ queryKind: 'phone', queryValue: '****0042' })).toBe('****0042')
    expect(lookupValue({ queryKind: 'phone', queryValue: '+62 800-1234-0042' })).toBe('****0042')
    expect(lookupValue({ queryKind: 'phone', queryValue: '****' })).toBe('—')
  })

  it('preserves numeric order references', () => {
    expect(lookupValue({ queryKind: 'order_number', queryValue: '00126981004' })).toBe('00126981004')
  })

  it('distinguishes a blocked attempt from zero matches', () => {
    expect(lookupCount({ rateLimited: true, resultCount: 0 })).toBe('—')
    expect(lookupCount({ rateLimited: false, resultCount: 0 })).toBe('0')
    expect(lookupCount({ rateLimited: false, resultCount: 3 })).toBe('3')
  })

  it('shows the same WIB instant across time zones including the date boundary', () => {
    expect(fmtLookupTime('2026-12-16T17:00:02Z')).toBe('17 Des 2026 00:00:02 WIB')
    expect(fmtLookupTime('2026-12-17T01:00:02+08:00')).toBe('17 Des 2026 00:00:02 WIB')
    expect(fmtLookupTime('')).toBe('—')
  })
})
