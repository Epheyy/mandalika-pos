import { describe, expect, it } from 'vitest'
import { parseHash } from '../../lib/router/hash'
import { cardLinkFor, deadStockQuery, scopeOutletId, lastSoldListLabel, summaryLine } from './daftarStok'

const base = { outlet: '', batas: '', q: '', hal: 1, per: 25 }
const OUTLET = '11111111-1111-1111-1111-111111111111'

describe('deadStockQuery', () => {
  it('asks for all outlets when combined is allowed and none is chosen', () => {
    expect(deadStockQuery(base, true, null)).toMatchObject({ outletId: 'all' })
  })
  it('uses the chosen outlet over all', () => {
    expect(deadStockQuery({ ...base, outlet: OUTLET }, true, null).outletId).toBe(OUTLET)
  })
  it('never asks a restricted manager for all: the chosen or the active outlet', () => {
    expect(deadStockQuery(base, false, 'active-1').outletId).toBe('active-1')
    expect(deadStockQuery({ ...base, outlet: OUTLET }, false, 'active-1').outletId).toBe(OUTLET)
  })
  it('sends no outlet for a user with no switch', () => {
    expect('outletId' in deadStockQuery(base, false, null)).toBe(false)
  })
  it('omits deadDays for the saved cut-off and sends a picked one', () => {
    expect('deadDays' in deadStockQuery(base, true, null)).toBe(false)
    expect(deadStockQuery({ ...base, batas: '180' }, true, null).deadDays).toBe(180)
  })
  it('drops an empty search and carries paging', () => {
    const p = deadStockQuery({ ...base, q: '  ', hal: 3, per: 50 }, true, null)
    expect(p.q).toBeUndefined()
    expect(p).toMatchObject({ page: 3, limit: 50 })
    expect(deadStockQuery({ ...base, q: ' musk ' }, true, null).q).toBe('musk')
  })
})

describe('scopeOutletId', () => {
  it('falls back to the home outlet for a restricted manager with no switcher choice', () => {
    expect(scopeOutletId(null, false, 'home-1')).toBe('home-1')
  })
  it('keeps the switcher choice', () => {
    expect(scopeOutletId('chosen', false, 'home-1')).toBe('chosen')
    expect(scopeOutletId('chosen', true, 'home-1')).toBe('chosen')
  })
  it('is empty for the combined scope and for a user with nothing', () => {
    expect(scopeOutletId(null, true, 'home-1')).toBe('')
    expect(scopeOutletId(null, false, null)).toBe('')
  })
  it('feeds deadStockQuery so the query names the home outlet, never all', () => {
    expect(deadStockQuery(base, false, scopeOutletId(null, false, 'home-1') || null).outletId).toBe('home-1')
  })
})

describe('lastSoldListLabel', () => {
  it('reads months and days together', () => {
    expect(lastSoldListLabel(126)).toBe('4 bln lalu (126 hari)')
  })
  it('names a variant that never sold', () => {
    expect(lastSoldListLabel(undefined)).toBe('Belum pernah terjual')
  })
  it('does not repeat the days under a month', () => {
    expect(lastSoldListLabel(12)).toBe('12 hari lalu')
  })
})

describe('summaryLine', () => {
  it('groups thousands the Indonesian way', () => {
    expect(summaryLine({ variants: 128, units: 1240, outlets: 23 })).toBe('128 varian · 1.240 unit · 23 outlet')
  })
})

describe('cardLinkFor', () => {
  const row = {
    outletId: OUTLET, outletName: 'BSD', productId: 'p1', productName: 'Tester Musk', variantSize: '5ml', sku: 'TM-5',
    stock: 20, inTransit: 0, stockedSince: '2026-01-01T03:00:00Z',
  }
  const NOW = '2026-12-02T05:00:00Z'

  it('opens the outlet card for the SKU from the last sale day to today in the outlet zone', () => {
    const hash = cardLinkFor({ ...row, lastSoldAt: '2026-07-29T17:30:00Z' }, 'Asia/Makassar', NOW)
    expect(hash).toContain(`lokasi=outlet%3A${OUTLET}`)
    const { path, query } = parseHash(hash)
    expect(path).toEqual(['inventori', 'stok', 'kartu-stok'])
    expect(query.sku).toBe('p1|5ml')
    // 17:30 UTC is already the next day in WITA.
    expect(query.dari).toBe('2026-07-30')
    expect(query.sampai).toBe('2026-12-02')
  })
  it('starts at the stocked-since day when the variant never sold', () => {
    const { query } = parseHash(cardLinkFor(row, 'Asia/Jakarta', NOW))
    expect(query.dari).toBe('2026-01-01')
  })
})
