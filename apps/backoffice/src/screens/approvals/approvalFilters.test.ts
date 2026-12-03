import { describe, expect, it } from 'vitest'
import { approvalFilterOf, approvalTypeLabel, kindOf, outletOf } from './approvalFilters'

const ID = '3f2a9c1d-1111-4222-8333-444455556666'

describe('approvalFilters', () => {
  it('sends only the filters that were chosen', () => {
    expect(approvalFilterOf({ outlet: '', jenis: '' })).toEqual({})
    expect(approvalFilterOf({ outlet: ID, jenis: '' })).toEqual({ outletId: ID })
    expect(approvalFilterOf({ outlet: '', jenis: 'count' })).toEqual({ kind: 'count' })
    expect(approvalFilterOf({ outlet: ID, jenis: 'adjustment' })).toEqual({ outletId: ID, kind: 'adjustment' })
  })
  it('round-trips the stock_io kind and labels every type', () => {
    expect(kindOf('stock_io')).toBe('stock_io')
    expect(approvalFilterOf({ outlet: '', jenis: 'stock_io' })).toEqual({ kind: 'stock_io' })
    expect(approvalFilterOf({ outlet: ID, jenis: 'stock_io' })).toEqual({ outletId: ID, kind: 'stock_io' })
    expect(approvalTypeLabel('stock_io')).toBe('Stok Masuk/Keluar')
    expect(approvalTypeLabel('adjustment')).toBe('Penyesuaian')
    expect(approvalTypeLabel('count')).toBe('Opname')
  })
  it('drops junk from a pasted link instead of sending it to the server', () => {
    expect(kindOf('opname')).toBe('')
    expect(outletOf('all')).toBe('')
    expect(outletOf('not-a-uuid')).toBe('')
    expect(approvalFilterOf({ outlet: 'x', jenis: 'y' })).toEqual({})
  })
})

describe('store_return kind', () => {
  it('is accepted by the filter and labelled Retur ke Gudang', () => {
    expect(kindOf('store_return')).toBe('store_return')
    expect(approvalFilterOf({ outlet: '', jenis: 'store_return' })).toEqual({ kind: 'store_return' })
    expect(approvalTypeLabel('store_return')).toBe('Retur ke Gudang')
  })
})
