import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PeriodCompareReport } from '@mandalika/api'
import { PeriodCompareView, type ProductViewState } from './PeriodCompareTab'

const A = { from: '2026-11-23', to: '2026-11-29' }
const B = { from: '2026-11-16', to: '2026-11-22' }
const noop = () => {}

const products = (n: number): PeriodCompareReport['products'] =>
  Array.from({ length: n }, (_, i) => ({
    productId: `p${i}`,
    productName: i < 4 ? `Holy Sweet ${i + 1}` : `Parfum ${i + 1}`,
    quantityA: 1,
    quantityB: 1,
    revenueA: 100000 - i,
    revenueB: 50000,
  }))
const reportOf = (n: number): PeriodCompareReport => ({
  a: { dateFrom: A.from, dateTo: A.to, netSales: 1000, transactions: 1, itemsSold: 1 },
  b: { dateFrom: B.from, dateTo: B.to, netSales: 500, transactions: 1, itemsSold: 1 },
  outlets: [{ outletId: 'o1', outletName: 'JKT', netSalesA: 1000, netSalesB: 500, transactionsA: 1, transactionsB: 1 }],
  products: products(n),
})
const render = (n: number, view: Partial<ProductViewState> = {}, showOutlets = true) =>
  renderToStaticMarkup(
    <PeriodCompareView
      report={reportOf(n)}
      loading={false}
      error={null}
      a={A}
      b={B}
      showOutlets={showOutlets}
      outletName={null}
      productView={{ search: '', sort: 'penjualan-a', showAll: false, setSearch: noop, setSort: noop, setShowAll: noop, ...view }}
      onRetry={noop}
    />,
  )

describe('Per produk footer', () => {
  it('counts the shown rows of the total and offers the rest while collapsed', () => {
    const out = render(54)
    expect(out).toContain('Menampilkan 50 dari 54 produk')
    expect(out).toContain('Tampilkan semua (54)')
    expect(out).not.toContain('Tampilkan lebih sedikit')
  })
  it('counts everything and offers to collapse once expanded', () => {
    const out = render(54, { showAll: true })
    expect(out).toContain('54 produk')
    expect(out).not.toContain('Menampilkan 50 dari')
    expect(out).toContain('Tampilkan lebih sedikit')
    expect(out).not.toContain('Tampilkan semua (')
  })
  it('has no buttons when everything fits', () => {
    const out = render(12)
    expect(out).toContain('12 produk')
    expect(out).not.toContain('Tampilkan semua')
    expect(out).not.toContain('Tampilkan lebih sedikit')
  })
  it('uses one toggle button with aria-expanded in both states', () => {
    const collapsed = render(54)
    expect(collapsed.match(/aria-expanded/g)).toHaveLength(1)
    expect(collapsed).toContain('aria-expanded="false"')
    const expanded = render(54, { showAll: true })
    expect(expanded.match(/aria-expanded/g)).toHaveLength(1)
    expect(expanded).toContain('aria-expanded="true"')
  })
  it('counts the results for the search term', () => {
    const out = render(54, { search: 'Holy Sweet' })
    expect(out).toContain('4 hasil untuk \u201cHoly Sweet\u201d')
    expect(out).not.toContain('Tampilkan semua')
  })
  it('keeps the empty text and drops the footer when nothing matches', () => {
    const out = render(54, { search: 'zzz' })
    expect(out).toContain('Tidak ada produk yang cocok')
    expect(out).not.toContain('hasil untuk')
  })
})

describe('export buttons sit in the table titles', () => {
  it('puts Per outlet and Per produk titles with their own Unduh buttons', () => {
    const out = render(3)
    const at = out.indexOf('data-testid="compare-per-produk"')
    expect(at).toBeGreaterThan(-1)
    expect(out.slice(0, at)).toContain('Per outlet')
    expect(out.slice(0, at)).toContain('Unduh CSV')
    expect(out.slice(at)).toContain('Unduh CSV')
  })
})

describe('comparison scope and recovery', () => {
  it('omits the outlet table and its export for a single outlet', () => {
    const html = render(3, {}, false)
    expect(html).not.toContain('Per outlet')
    expect(html).toContain('Per produk')
    expect(html.match(/aria-label="Unduh CSV"/g)).toHaveLength(1)
  })
  it('keeps the last figures visible but disables stale downloads until retry', () => {
    const html = renderToStaticMarkup(
      <PeriodCompareView report={reportOf(2)} a={A} b={B} loading={false} error="Koneksi terputus"
        showOutlets outletName={null} onRetry={noop}
        productView={{ search: '', sort: 'naik', showAll: false, setSearch: noop, setSort: noop, setShowAll: noop }} />,
    )
    expect(html).toContain('Coba lagi')
    expect(html).toContain('Holy Sweet 1')
    expect(html.match(/<button[^>]*disabled=""[^>]*aria-label="Unduh /g)).toHaveLength(4)
  })
})
