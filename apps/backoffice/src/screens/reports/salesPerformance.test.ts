import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@mandalika/api'
import {
  RATINGS_PAGE_SIZE, avgText, isProblemTag, monthOfDay, monthRange, percentText, ratingFlags, ratingTagLabel, ratingsParams,
  ratingsSalesmanFilter, salesmanLabel, splitCurrency, starShares,
} from './salesPerformance'

describe('salesPerformance helpers', () => {
  it('splitCurrency separates Rp from the digits at the no-break space Intl puts there', () => {
    expect(splitCurrency('Rp\u00a084.553.900.000')).toEqual({ unit: 'Rp', amount: '84.553.900.000' })
    expect(splitCurrency('-Rp\u00a01.500')).toEqual({ unit: '-Rp', amount: '1.500' })
    expect(splitCurrency('Rp 0')).toEqual({ unit: 'Rp', amount: '0' })
    expect(splitCurrency('80642')).toEqual({ unit: '', amount: '80642' })
  })
  it('monthRange gives the first and last day, leap years included', () => {
    expect(monthRange('2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(monthRange('2026-02')?.to).toBe('2026-02-28')
    expect(monthRange('')).toBeNull()
    expect(monthRange('2026-13')).toBeNull()
  })
  it('monthOfDay takes the month of a business day', () => {
    expect(monthOfDay('2026-11-27')).toBe('2026-11')
    expect(monthOfDay('semua')).toBe('')
  })
  it('formats percent and average', () => {
    expect(percentText(0.4286)).toBe('43%')
    expect(percentText(NaN)).toBe('0%')
    expect(avgText(4.256)).toBe('4,3')
    expect(avgText(undefined)).toBe('-')
  })
  it('starShares sums to 100 or is all zero', () => {
    expect(starShares([0, 0, 0, 0, 0])).toEqual([0, 0, 0, 0, 0])
    const s = starShares([1, 0, 0, 1, 2])
    expect(s).toEqual([25, 0, 0, 25, 50])
    expect(starShares([1])).toEqual([100, 0, 0, 0, 0])
  })
  it('names the Tanpa sales row and filters it with "none"', () => {
    expect(salesmanLabel({ salesmanName: 'x' })).toBe('Tanpa sales')
    expect(salesmanLabel({ salesmanId: 'u1', salesmanName: 'Rina' })).toBe('Rina')
    expect(ratingsSalesmanFilter({})).toBe('none')
    expect(ratingsSalesmanFilter({ salesmanId: 'u1' })).toBe('u1')
  })
  it('builds drill-down params, omitting empty outlet and unset flag', () => {
    expect(ratingsParams({ dateFrom: 'a', dateTo: 'b', outletId: '', salesmanId: 'none', flaggedOnly: false, page: 2 })).toEqual({
      dateFrom: 'a', dateTo: 'b', salesmanId: 'none', page: 2, limit: RATINGS_PAGE_SIZE,
    })
    expect(ratingsParams({ dateFrom: 'a', dateTo: 'b', outletId: 'o1', salesmanId: 'u1', flaggedOnly: true, page: 1 })).toMatchObject({
      outletId: 'o1', flaggedOnly: true,
    })
  })
  it('labels tags and flags', () => {
    expect(ratingTagLabel('paham_produk')).toBe('Paham produk')
    expect(ratingTagLabel('zzz')).toBe('zzz')
    const expected: Record<string, string> = {
      ramah: 'Ramah', membantu: 'Membantu', paham_produk: 'Paham produk', cepat: 'Cepat',
      kurang_ramah: 'Kurang ramah', kurang_membantu: 'Kurang membantu', kurang_paham_produk: 'Kurang paham produk',
      lama_menunggu: 'Lama menunggu', produk_tidak_sesuai: 'Produk tidak sesuai',
    }
    for (const [code, label] of Object.entries(expected)) expect(ratingTagLabel(code)).toBe(label)
    expect(ratingFlags({ flagFast: true, flagSameNetwork: true })).toHaveLength(2)
    expect(ratingFlags({ flagFast: false, flagSameNetwork: false })).toEqual([])
  })
})

describe('isProblemTag', () => {
  it('is true only for the five problem codes', () => {
    for (const c of ['kurang_ramah', 'kurang_membantu', 'kurang_paham_produk', 'lama_menunggu', 'produk_tidak_sesuai']) {
      expect(isProblemTag(c)).toBe(true)
    }
    for (const c of ['ramah', 'membantu', 'paham_produk', 'cepat', 'zzz', '']) expect(isProblemTag(c)).toBe(false)
  })
})

describe('getSalesPerformance request (real client)', () => {
  const ok = () => new Response(JSON.stringify({ data: [], totals: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  it('sends no outletId on "Semua outlet" (the tab passes outletId: undefined)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok())
    vi.stubGlobal('fetch', fetchMock)
    try {
      const api = createClient({ baseUrl: 'http://x', getToken: () => 't' })
      await api.getSalesPerformance({ dateFrom: '2026-11-23', dateTo: '2026-11-27', outletId: undefined })
      const url = new URL(String(fetchMock.mock.calls[0][0]))
      expect(url.searchParams.has('outletId')).toBe(false)
      expect(url.search).not.toContain('undefined')
      expect(url.searchParams.get('dateFrom')).toBe('2026-11-23')
      expect(url.searchParams.get('dateTo')).toBe('2026-11-27')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('keeps a picked outlet', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok())
    vi.stubGlobal('fetch', fetchMock)
    try {
      const api = createClient({ baseUrl: 'http://x', getToken: () => 't' })
      await api.getSalesPerformance({ dateFrom: '2026-11-01', dateTo: '2026-11-30', outletId: 'o-1' })
      expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('outletId')).toBe('o-1')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
