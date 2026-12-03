import { describe, expect, it } from 'vitest'
import { parseHash } from '../../lib/router/hash'
import { parseListState } from '../../lib/router/useListState'
import {
  STORE_RETURN_LIST_SCHEMA,
  isStoreReturnListPath,
  storeReturnHash,
  storeReturnPageOf,
  storeReturnSizeOf,
  storeReturnStatusOf,
  storeReturnTabOf,
  storeReturnViewFromPath,
  type StoreReturnView,
} from './storeReturnRoute'

const ID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'
const view = (hash: string) => storeReturnViewFromPath(parseHash(hash).path)

describe('store return views in the path', () => {
  it('reads list, new, detail and edit', () => {
    expect(view('#/retur-gudang')).toEqual({ kind: 'list' })
    expect(view('#/retur-gudang/baru')).toEqual({ kind: 'create' })
    expect(view(`#/retur-gudang/${ID}`)).toEqual({ kind: 'detail', id: ID })
    expect(view(`#/retur-gudang/${ID}/ubah`)).toEqual({ kind: 'edit', id: ID })
  })
  it('treats junk as the list (ids reach API URLs)', () => {
    expect(view('#/retur-gudang/..%2F..%2Fauth%2Fme')).toEqual({ kind: 'list' })
    expect(view('#/retur-gudang/..%2Fx/ubah')).toEqual({ kind: 'list' })
    expect(view('#/retur-gudang/lain')).toEqual({ kind: 'list' })
  })
  it('round-trips every view through its hash', () => {
    const views: StoreReturnView[] = [{ kind: 'list' }, { kind: 'create' }, { kind: 'detail', id: ID }, { kind: 'edit', id: ID }]
    for (const v of views) expect(view(storeReturnHash(v))).toEqual(v)
    expect(storeReturnHash({ kind: 'list' })).toBe('#/retur-gudang')
    expect(storeReturnHash({ kind: 'create' })).toBe('#/retur-gudang/baru')
    expect(storeReturnHash({ kind: 'detail', id: ID })).toBe(`#/retur-gudang/${ID}`)
    expect(storeReturnHash({ kind: 'edit', id: ID })).toBe(`#/retur-gudang/${ID}/ubah`)
  })
  it('knows the list entry whatever filters it carries', () => {
    expect(isStoreReturnListPath(parseHash('#/retur-gudang?tab=masuk').path)).toBe(true)
    expect(isStoreReturnListPath(parseHash(`#/retur-gudang/${ID}`).path)).toBe(false)
  })
})

describe('store return list state', () => {
  const read = (query: Record<string, string>) => parseListState(STORE_RETURN_LIST_SCHEMA, query)
  it('defaults to the outlet tab, no filters, page 1 of 25', () => {
    expect(read({})).toEqual({ tab: 'outlet', status: '', q: '', hal: 1, per: 25 })
  })
  it('reads the incoming tab and the filters', () => {
    expect(read({ tab: 'masuk', status: 'sent', q: 'RT-2026', hal: '2', per: '50' })).toEqual({
      tab: 'masuk', status: 'sent', q: 'RT-2026', hal: 2, per: 50,
    })
  })
  it('falls back to the defaults on junk', () => {
    expect(storeReturnTabOf('lain')).toBe('outlet')
    expect(storeReturnTabOf('masuk')).toBe('masuk')
    expect(storeReturnStatusOf('bogus')).toBe('')
    expect(storeReturnStatusOf('checked_in')).toBe('checked_in')
    expect(storeReturnPageOf(0)).toBe(1)
    expect(storeReturnPageOf(Number.NaN)).toBe(1)
    expect(storeReturnPageOf(3.7)).toBe(3)
    expect(storeReturnSizeOf(7)).toBe(25)
    expect(storeReturnSizeOf(100)).toBe(100)
  })
})
