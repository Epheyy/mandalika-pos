import { describe, expect, it } from 'vitest'
import { parseHash } from '../../lib/router/hash'
import { newDocumentOutlet, stockIoHash, stockIoLinkFor, stockIoViewFromPath, type StockIoView } from './stockIoRoute'

const ID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'
const OUTLET = '11111111-1111-4111-8111-111111111111'
const PRODUCT = '22222222-2222-4222-8222-222222222222'
const BASE = '#/inventori/stok-masuk-keluar'

const view = (hash: string) => {
  const loc = parseHash(hash)
  return stockIoViewFromPath(loc.path, new URLSearchParams(loc.query))
}
const roundTrip = (v: StockIoView) => view(stockIoHash(v))

describe('stock in/out views in the path', () => {
  it('reads the four views', () => {
    expect(view(BASE)).toEqual({ kind: 'list' })
    expect(view(`${BASE}/baru`)).toEqual({ kind: 'create' })
    expect(view(`${BASE}/${ID}`)).toEqual({ kind: 'detail', id: ID })
    expect(view(`${BASE}/${ID}/ubah`)).toEqual({ kind: 'edit', id: ID })
  })

  it('writes the canonical hashes', () => {
    expect(stockIoHash({ kind: 'list' })).toBe(BASE)
    expect(stockIoHash({ kind: 'create' })).toBe(`${BASE}/baru`)
    expect(stockIoHash({ kind: 'detail', id: ID })).toBe(`${BASE}/${ID}`)
    expect(stockIoHash({ kind: 'edit', id: ID })).toBe(`${BASE}/${ID}/ubah`)
    expect(stockIoHash({ kind: 'list', outletId: OUTLET })).toBe(`${BASE}?lokasi=outlet%3A${OUTLET}`)
  })

  it('round-trips every view, with and without an outlet', () => {
    const views: StockIoView[] = [
      { kind: 'list' },
      { kind: 'list', outletId: OUTLET },
      { kind: 'create' },
      { kind: 'create', outletId: OUTLET },
      { kind: 'create', prefill: { productId: PRODUCT, variantSize: '50ml' } },
      { kind: 'create', outletId: OUTLET, prefill: { productId: PRODUCT, variantSize: '50ml | x', direction: 'in' } },
      { kind: 'create', prefill: { productId: PRODUCT, variantSize: '50ml', direction: 'out' } },
      { kind: 'detail', id: ID },
      { kind: 'edit', id: ID },
      { kind: 'detail', id: ID, outletId: OUTLET },
      { kind: 'edit', id: ID, outletId: OUTLET },
    ]
    for (const v of views) expect(roundTrip(v)).toEqual(v)
  })

  it('reads the prefill direction from arah', () => {
    expect(view(`${BASE}/baru?produk=${PRODUCT}%7C50ml&arah=masuk`)).toEqual({
      kind: 'create',
      prefill: { productId: PRODUCT, variantSize: '50ml', direction: 'in' },
    })
    expect(view(`${BASE}/baru?produk=${PRODUCT}%7C50ml&arah=zzz`)).toEqual({
      kind: 'create',
      prefill: { productId: PRODUCT, variantSize: '50ml' },
    })
  })

  it('drops a lokasi that is not an outlet', () => {
    expect(view(`${BASE}?lokasi=warehouse:${OUTLET}`)).toEqual({ kind: 'list' })
    expect(view(`${BASE}?lokasi=outlet:../x`)).toEqual({ kind: 'list' })
    expect(view(`${BASE}/baru?lokasi=outlet:`)).toEqual({ kind: 'create' })
  })

  it('creates without a prefill when produk holds no bar', () => {
    expect(view(`${BASE}/baru?produk=abc`)).toEqual({ kind: 'create' })
    expect(view(`${BASE}/baru?produk=${PRODUCT}%7C`)).toEqual({ kind: 'create' })
  })

  it('treats an id that is not a uuid as the list (ids reach API URLs)', () => {
    expect(view(`${BASE}/..%2F..%2Fauth%2Fme`)).toEqual({ kind: 'list' })
    expect(view(`${BASE}/..%2Fx/ubah`)).toEqual({ kind: 'list' })
  })
})

describe('detail and edit carry the document outlet', () => {
  it('writes lokasi on detail and edit', () => {
    expect(stockIoHash({ kind: 'detail', id: ID, outletId: OUTLET })).toBe(`${BASE}/${ID}?lokasi=outlet%3A${OUTLET}`)
    expect(stockIoHash({ kind: 'edit', id: ID, outletId: OUTLET })).toBe(`${BASE}/${ID}/ubah?lokasi=outlet%3A${OUTLET}`)
  })
  it('ignores a lokasi that is not an outlet', () => {
    expect(view(`${BASE}/${ID}?lokasi=warehouse:${OUTLET}`)).toEqual({ kind: 'detail', id: ID })
  })
})

describe('newDocumentOutlet', () => {
  it('prefers the URL outlet, then the active one, then the picked one', () => {
    expect(newDocumentOutlet(OUTLET, 'a', 'p')).toBe(OUTLET)
    expect(newDocumentOutlet(undefined, 'a', 'p')).toBe('a')
    expect(newDocumentOutlet(undefined, null, 'p')).toBe('p')
    expect(newDocumentOutlet(undefined, null, '')).toBeNull()
  })
})

describe('stockIoLinkFor', () => {
  it('links an outlet row to a prefilled create view for that outlet', () => {
    const hash = stockIoLinkFor({ kind: 'outlet', id: OUTLET }, { productId: PRODUCT, variantSize: '50ml' })
    expect(hash).toContain(`lokasi=outlet%3A${OUTLET}`)
    expect(view(hash as string)).toEqual({ kind: 'create', outletId: OUTLET, prefill: { productId: PRODUCT, variantSize: '50ml' } })
  })
  it('carries the direction', () => {
    const hash = stockIoLinkFor({ kind: 'outlet', id: OUTLET }, { productId: PRODUCT, variantSize: '50ml' }, 'in')
    expect(view(hash as string)).toMatchObject({ kind: 'create', prefill: { direction: 'in' } })
  })
  it('links an outlet without a row to a blank create view', () => {
    expect(view(stockIoLinkFor({ kind: 'outlet', id: OUTLET }) as string)).toEqual({ kind: 'create', outletId: OUTLET })
  })
  it('has no link for a warehouse', () => {
    expect(stockIoLinkFor({ kind: 'warehouse', id: OUTLET }, { productId: PRODUCT, variantSize: '50ml' })).toBeNull()
  })
})
