import { describe, expect, it } from 'vitest'
import { parseHash } from '../../lib/router/hash'
import {
  LIST_KINDS, avgPerDayLabel, cardLinkFor, deadStockQuery, levelsCardLinkFor, levelsSummaryLine, listKind, minParts,
  outletParam, outletSelectValue, scopeOutletId, lastSoldListLabel, stockLevelsQuery, summaryLine,
} from './daftarStok'

const base = { daftar: 'mati', outlet: '', batas: '', q: '', hal: 1, per: 25 }
const OUTLET = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'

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

describe('outletSelectValue agrees with the query', () => {
  // The screen builds the query exactly as DaftarStokList does: the scope outlet only for a user who can switch.
  const both = (state: typeof base, allowCombined: boolean, switcher: string | null, home: string | null) => {
    const scope = scopeOutletId(switcher, allowCombined, home)
    return { select: outletSelectValue(state, allowCombined, scope), query: deadStockQuery(state, allowCombined, scope || null) }
  }
  it('combined view allowed and the switcher on X: both show all outlets', () => {
    const { select, query } = both(base, true, OUTLET, null)
    expect(select).toBe('')
    expect(query.outletId).toBe('all')
  })
  it('combined view allowed and outlet Y picked: both name Y', () => {
    const { select, query } = both({ ...base, outlet: OTHER }, true, OUTLET, null)
    expect(select).toBe(OTHER)
    expect(query.outletId).toBe(OTHER)
  })
  it('restricted manager: the active outlet by default, the picked one otherwise, never all', () => {
    const dflt = both(base, false, OUTLET, null)
    expect(dflt.select).toBe(OUTLET)
    expect(dflt.query.outletId).toBe(OUTLET)
    const picked = both({ ...base, outlet: OTHER }, false, OUTLET, null)
    expect(picked.select).toBe(OTHER)
    expect(picked.query.outletId).toBe(OTHER)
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

describe('listKind and LIST_KINDS', () => {
  it('lists the three lists in picker order', () => {
    expect(LIST_KINDS.map((k) => k.label)).toEqual(['Stok mati', 'Stok rendah', 'Stok berlebih'])
  })
  it('reads the list from the state and falls back to mati for anything unknown', () => {
    expect(listKind({ ...base, daftar: 'rendah' })).toBe('rendah')
    expect(listKind({ ...base, daftar: 'berlebih' })).toBe('berlebih')
    expect(listKind({ ...base, daftar: 'x' })).toBe('mati')
    expect(listKind(base)).toBe('mati')
  })
})

describe('outletParam', () => {
  it('is all for a combined-scope user, the chosen or active outlet otherwise, empty for no switch', () => {
    expect(outletParam(base, true, null)).toBe('all')
    expect(outletParam({ ...base, outlet: OUTLET }, true, null)).toBe(OUTLET)
    expect(outletParam(base, false, 'active-1')).toBe('active-1')
    expect(outletParam(base, false, null)).toBe('')
  })
})

describe('stockLevelsQuery', () => {
  it('asks an admin for all outlets', () => {
    expect(stockLevelsQuery(base, 'low', true, null)).toMatchObject({ kind: 'low', outletId: 'all', page: 1, limit: 25 })
  })
  it('never asks a restricted manager for all: the chosen or own outlet', () => {
    expect(stockLevelsQuery(base, 'over', false, 'active-1')).toMatchObject({ kind: 'over', outletId: 'active-1' })
    expect(stockLevelsQuery({ ...base, outlet: OUTLET }, 'low', false, 'active-1').outletId).toBe(OUTLET)
  })
  it('sends no outlet for a single-outlet user and carries the search and paging', () => {
    const p = stockLevelsQuery({ ...base, q: ' musk ', hal: 2, per: 50 }, 'low', false, null)
    expect('outletId' in p).toBe(false)
    expect(p).toMatchObject({ q: 'musk', page: 2, limit: 50 })
    expect('deadDays' in p).toBe(false)
    expect('q' in stockLevelsQuery({ ...base, q: '  ' }, 'low', true, null)).toBe(false)
  })
})

describe('minParts', () => {
  const r = { outletId: OUTLET, outletName: 'BSD', productId: 'p1', productName: 'X', variantSize: '5ml', sku: 'X-5', stock: 1,
    inTransit: 0, outstanding: 0, soldLast30: 0, sellingDays: 30, leadTimeDays: 3 }
  it('names the source of the minimum', () => {
    expect(minParts({ ...r, min: 10, minSource: 'par' })).toEqual({ value: '10', source: 'PAR' })
    expect(minParts({ ...r, min: 3, minSource: 'computed' })).toEqual({ value: '3', source: 'hitung' })
    expect(minParts(r)).toEqual({ value: '-', source: null })
  })
})

describe('avgPerDayLabel', () => {
  it('shows one decimal with a decimal comma', () => {
    expect(avgPerDayLabel(60, 30)).toBe('2,0')
    expect(avgPerDayLabel(12, 30)).toBe('0,4')
  })
  it('marks a positive average that rounds to zero, and zero', () => {
    expect(avgPerDayLabel(1, 30)).toBe('<0,1')
    expect(avgPerDayLabel(0, 30)).toBe('0')
  })
})

describe('levelsSummaryLine', () => {
  it('adds the saran units on the low list only, grouped the Indonesian way', () => {
    expect(levelsSummaryLine({ variants: 42, outlets: 23, saranUnits: 312 }, 'low')).toBe('42 varian · 23 outlet · saran 312 unit')
    expect(levelsSummaryLine({ variants: 1042, outlets: 23, saranUnits: 1312 }, 'low')).toBe('1.042 varian · 23 outlet · saran 1.312 unit')
    expect(levelsSummaryLine({ variants: 42, outlets: 23, saranUnits: 0 }, 'over')).toBe('42 varian · 23 outlet')
  })
})

describe('levelsCardLinkFor', () => {
  const row = { outletId: OUTLET, productId: 'p1', productName: 'Tester Musk', variantSize: '5ml', sku: 'TM-5' }
  it('opens the outlet card for the SKU over the 30 days ending today in the outlet zone', () => {
    const hash = levelsCardLinkFor(row, 'Asia/Makassar', '2026-12-02T17:30:00Z')
    expect(hash).toContain(`lokasi=outlet%3A${OUTLET}`)
    const { path, query } = parseHash(hash)
    expect(path).toEqual(['inventori', 'stok', 'kartu-stok'])
    expect(query.sku).toBe('p1|5ml')
    // 17:30 UTC is already 3 December in WITA.
    expect(query.sampai).toBe('2026-12-03')
    expect(query.dari).toBe('2026-11-04')
  })
})
