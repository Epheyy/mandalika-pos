import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { rankingView } from './rankingView'
import { ProductRanking } from './ProductRanking'

const make = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i + 1}`, qty: 100 - i }))
const top = make('T', 10)
const bottom = make('B', 10)

describe('rankingView', () => {
  it('shows the first four rows and offers all ten', () => {
    const v = rankingView(top, bottom, 'top', false)
    expect(v.rows.map((r) => r.name)).toEqual(['T1', 'T2', 'T3', 'T4'])
    expect(v.toggleLabel).toBe('Tampilkan 10 produk')
  })
  it('reads "Tampilkan lebih sedikit" once expanded and lists every row', () => {
    const v = rankingView(top, bottom, 'top', true)
    expect(v.rows).toHaveLength(10)
    expect(v.toggleLabel).toBe('Tampilkan lebih sedikit')
  })
  it('switches to the bottom list and keeps the expanded state', () => {
    const v = rankingView(top, bottom, 'bottom', true)
    expect(v.rows[0].name).toBe('B1')
    expect(v.rows).toHaveLength(10)
  })
  it('has no button at four rows or fewer', () => {
    expect(rankingView(make('T', 4), bottom, 'top', false)).toEqual({ rows: make('T', 4), toggleLabel: null })
    expect(rankingView(make('T', 2), bottom, 'top', true).toggleLabel).toBeNull()
  })
})

describe('ProductRanking', () => {
  it('opens on Teratas with four rows, the sub line and a labelled select', () => {
    const html = renderToStaticMarkup(<ProductRanking top={top} bottom={bottom} />)
    expect(html).toContain('Peringkat produk')
    expect(html).toContain('Unit terjual per varian')
    expect(html).toContain('aria-label="Urutan peringkat"')
    expect(html).toContain('Teratas')
    expect(html).toContain('Terbawah')
    expect(html).toContain('T4')
    expect(html).not.toContain('T5')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Tampilkan 10 produk')
  })
  it('keeps the empty text and shows no button without sales', () => {
    const html = renderToStaticMarkup(<ProductRanking top={[]} bottom={[]} />)
    expect(html).toContain('Belum ada penjualan')
    expect(html).not.toContain('aria-expanded')
  })
})
