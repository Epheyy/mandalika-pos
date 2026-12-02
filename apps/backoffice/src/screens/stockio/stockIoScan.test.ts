import { describe, expect, it } from 'vitest'
import type { Product } from '@mandalika/api'
import { applyScan, buildScanCatalog, handleScanEnter, resolveCode, type LineFactory, type ScanVariant } from './stockIoScan'
import type { FormLine } from './stockIoForm'

const prod = (id: string, name: string, variants: Array<{ size: string; sku?: string; barcode?: string }>, isActive = true) =>
  ({ id, name, isActive, variants }) as unknown as Product

const products = [
  prod('p1', 'Rose', [{ size: '30ml', sku: 'ros-30', barcode: '8990001' }, { size: '50ml', sku: 'SHARED' }]),
  prod('p2', 'Musk', [{ size: '30ml', sku: 'shared' }, { size: '50ml', sku: 'MSK-50', barcode: 'ROS-30' }]),
  prod('p3', 'Old', [{ size: '30ml', sku: 'OLD-1', barcode: '777' }], false),
]
const cat = buildScanCatalog(products)

let n = 0
const factory: LineFactory = (v, direction) => ({
  key: `k${n++}`,
  productId: v.productId,
  variantSize: v.variantSize,
  productName: v.productName,
  stockNow: 5,
  direction,
  qty: '1',
  reasonCode: '',
  note: '',
})
const rose: ScanVariant = { productId: 'p1', variantSize: '30ml', productName: 'Rose' }

describe('resolveCode', () => {
  it('matches a barcode exactly', () => {
    expect(resolveCode(cat, '8990001')).toEqual({ kind: 'ok', v: rose })
  })
  it('lets a barcode beat a SKU', () => {
    const r = resolveCode(cat, 'ROS-30')
    expect(r).toEqual({ kind: 'ok', v: { productId: 'p2', variantSize: '50ml', productName: 'Musk' } })
  })
  it('matches a SKU case-insensitively', () => {
    expect(resolveCode(cat, 'ros-30 ')).toEqual({ kind: 'ok', v: rose })
    expect(resolveCode(cat, 'msk-50').kind).toBe('ok')
  })
  it('is ambiguous for a SKU shared by variants', () => {
    expect(resolveCode(cat, 'shared')).toEqual({ kind: 'ambiguous' })
  })
  it('treats inactive products as unknown', () => {
    expect(resolveCode(cat, '777')).toEqual({ kind: 'unknown' })
    expect(resolveCode(cat, 'old-1')).toEqual({ kind: 'unknown' })
  })
  it('is unknown for an unmatched code', () => {
    expect(resolveCode(cat, 'zzz')).toEqual({ kind: 'unknown' })
  })
})

describe('applyScan', () => {
  it('adds a new line first', () => {
    const r = applyScan([], rose, 'in', factory)
    expect(r.result).toBe('added')
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0]).toMatchObject({ direction: 'in', qty: '1', reasonCode: '', note: '' })
  })
  it('increments the last matching line in the same direction', () => {
    const first = applyScan([], rose, 'in', factory).lines
    const r = applyScan(first, rose, 'in', factory)
    expect(r.result).toBe('incremented')
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0].qty).toBe('2')
  })
  it('adds a new line for the other direction', () => {
    const first = applyScan([], rose, 'in', factory).lines
    const r = applyScan(first, rose, 'out', factory)
    expect(r.result).toBe('added')
    expect(r.lines).toHaveLength(2)
    expect(r.lines[1].direction).toBe('out')
  })
  it('resets a non-numeric qty to 1', () => {
    const base: FormLine = { ...factory(rose, 'in'), qty: 'abc' }
    expect(applyScan([base], rose, 'in', factory).lines[0].qty).toBe('1')
  })
  it('increments the last of several matching lines', () => {
    const a: FormLine = { ...factory(rose, 'in'), reasonCode: 'other', qty: '3' }
    const b: FormLine = { ...factory(rose, 'in'), qty: '4' }
    const r = applyScan([a, b], rose, 'in', factory)
    expect(r.lines.map((l) => l.qty)).toEqual(['3', '5'])
  })
  it('refuses the 501st new line and leaves lines unchanged', () => {
    const full = Array.from({ length: 500 }, (_, i) => factory({ ...rose, productId: `x${i}` }, 'in'))
    const r = applyScan(full, rose, 'in', factory)
    expect(r.result).toBe('limit')
    expect(r.lines).toBe(full)
  })
  it('still increments when at 500 lines', () => {
    const full = Array.from({ length: 499 }, (_, i) => factory({ ...rose, productId: `x${i}` }, 'in'))
    full.push(factory(rose, 'in'))
    expect(applyScan(full, rose, 'in', factory).result).toBe('incremented')
  })
  it('does not mutate its input', () => {
    const first = applyScan([], rose, 'in', factory).lines
    const snapshot = JSON.stringify(first)
    const arr = Object.freeze([...first.map((l) => Object.freeze({ ...l }))])
    applyScan(arr, rose, 'in', factory)
    applyScan(arr, rose, 'out', factory)
    expect(JSON.stringify(arr)).toBe(snapshot)
  })
})

describe('handleScanEnter', () => {
  it('adds, clears the box and reports it', () => {
    const r = handleScanEnter(' 8990001 ', cat, [], 'in', factory)
    expect(r.lines).toHaveLength(1)
    expect(r.clearSearch).toBe(true)
    expect(r.selectSearch).toBe(false)
    expect(r.message).toBe('Ditambahkan: Rose · 30ml')
  })
  it('reports an increment with the new qty', () => {
    const first = handleScanEnter('8990001', cat, [], 'in', factory).lines
    const r = handleScanEnter('8990001', cat, first, 'in', factory)
    expect(r.message).toBe('+1: Rose · 30ml (2)')
    expect(r.clearSearch).toBe(true)
  })
  it('keeps the text for an unknown code', () => {
    const r = handleScanEnter('nope', cat, [], 'in', factory)
    expect(r.message).toBe('Kode tidak dikenal: nope')
    expect(r.clearSearch).toBe(false)
    expect(r.selectSearch).toBe(true)
    expect(r.lines).toEqual([])
  })
  it('keeps the text for an ambiguous SKU', () => {
    const r = handleScanEnter('shared', cat, [], 'in', factory)
    expect(r.message).toBe('SKU dipakai beberapa varian. Scan barcode-nya.')
    expect(r.clearSearch).toBe(false)
    expect(r.selectSearch).toBe(true)
  })
  it('reports the line limit and keeps the text', () => {
    const full = Array.from({ length: 500 }, (_, i) => factory({ ...rose, productId: `x${i}` }, 'in'))
    const r = handleScanEnter('8990001', cat, full, 'in', factory)
    expect(r.message).toBe('Maksimal 500 baris per dokumen.')
    expect(r.clearSearch).toBe(false)
    expect(r.selectSearch).toBe(true)
    expect(r.lines).toBe(full)
  })
  it('ignores empty input', () => {
    const r = handleScanEnter('   ', cat, [], 'in', factory)
    expect(r).toMatchObject({ message: null, clearSearch: false, selectSearch: false })
  })
})
