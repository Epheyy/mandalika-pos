import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SalesPerformanceReport, SalesRating } from '@mandalika/api'
import { RatingsList } from './SalesRatingsPanel'
import { filterSalesReport, sortSalesRows, salesCsvRow } from './salesPerformance'
import { SalesPerformanceView } from './SalesPerformanceTab'

const report = {
  data: [
    {
      salesmanId: 'u1', salesmanName: 'Rina', transactions: 10, revenue: 1500000, receiptsSent: 8, ratingsReceived: 4,
      responseRate: 0.5, avgStars: 4.25, starCounts: [0, 0, 1, 1, 2], flaggedCount: 2,
      latestComments: [
        { stars: 5, comment: 'Ramah sekali', createdAt: '2026-11-20T03:00:00Z' },
        { stars: 3, comment: 'Biasa saja', createdAt: '2026-11-19T03:00:00Z' },
      ],
    },
    {
      salesmanName: '', transactions: 3, revenue: 300000, receiptsSent: 0, ratingsReceived: 0,
      responseRate: 0, starCounts: [0, 0, 0, 0, 0], flaggedCount: 0, latestComments: [],
    },
  ],
  totals: { transactions: 13, revenue: 1800000, receiptsSent: 8, ratingsReceived: 4, responseRate: 0.5, avgStars: 4.25, starCounts: [0, 0, 1, 1, 2], flaggedCount: 2 },
} as unknown as SalesPerformanceReport

const view = (r: SalesPerformanceReport | undefined) =>
  renderToStaticMarkup(<SalesPerformanceView report={r} loading={false} error={null} onRetry={() => {}} onOpen={() => {}} />)

describe('SalesPerformanceTab', () => {
  it('renders the summary strip, one row per salesperson and the Tanpa sales row', () => {
    const out = view(report)
    for (const h of ['Transaksi', 'Penjualan bersih', 'Struk terkirim', 'Penilaian', 'Respons', 'Ditandai']) expect(out).toContain(h)
    for (const l of ['Tingkat respons', 'Rata-rata bintang']) expect(out).toMatch(new RegExp(`<dt[^>]*>${l}</dt>`))
    expect(out).toContain('<dl role="group" aria-label="Ringkasan"')
    expect(out.match(/<tbody[\s\S]*<\/tbody>/)?.[0].match(/<tr/g)).toHaveLength(2)
    expect(out).toContain('Rina')
    expect(out).toContain('Tanpa sales')
    expect(out).toContain('50%')
    expect(out).toContain('4,3')
    expect(out).toContain('Ramah sekali')
    expect(out).toContain('Dinilai &lt; 60 detik')
  })
  it('allows wrapping between Rp and a long amount', () => {
    const out = view({ ...report, totals: { ...report.totals, revenue: 84553900000 } })
    const strip = out.match(/<dl role="group" aria-label="Ringkasan" class="([^"]*)">/)
    expect(strip?.[1].split(' ')).toEqual(expect.arrayContaining(['grid-cols-2', 'md:grid-cols-4']))
    expect(strip?.[1]).not.toContain('lg:grid-cols-6')
    expect(out).toContain('Rp 84.553.900.000')
    expect(out).not.toContain('Rp\u00a084.553.900.000')
  })
  it('recalculates weighted ratings and response over selected salespeople', () => {
    const other = { ...report.data[0], salesmanId: 'u2', salesmanName: 'Rini', revenue: 200000, transactions: 2,
      receiptsSent: 2, ratingsReceived: 1, starCounts: [1, 0, 0, 0, 0], avgStars: 1, flaggedCount: 0 }
    const both = { ...report, data: [...report.data, other] }
    expect(filterSalesReport(both, ' RiN ', '').totals).toMatchObject({
      revenue: 1700000, transactions: 12, ratingsReceived: 5, responseRate: 0.5, avgStars: 3.6, flaggedCount: 2,
    })
    expect(filterSalesReport(both, '', 'ditandai').data).toEqual([report.data[0]])
    expect(filterSalesReport(both, 'tanpa', 'belum').data).toEqual([report.data[1]])
    expect(filterSalesReport(both, 'tanpa', 'dinilai').totals.avgStars).toBeUndefined()
  })
  it('keeps missing ratings last and exports numeric negative sales without comments', () => {
    const negative = { ...report.data[1], revenue: -75000 }
    expect(sortSalesRows([negative, report.data[0]], 'avgStars', 'asc')[1]).toBe(negative)
    expect(sortSalesRows([report.data[0], negative], 'revenue', 'asc')[0]).toBe(negative)
    expect(salesCsvRow(negative)).toMatchObject({ Sales: 'Tanpa sales', 'Penjualan bersih (Rp)': -75000, 'Rata-rata bintang': '', 'Respons (%)': '' })
    expect(JSON.stringify(salesCsvRow(report.data[0]))).not.toContain('Ramah sekali')
  })
  it('keeps missing totals distinct from a successful empty response', () => {
    expect(view(undefined)).not.toContain('Rp 0')
    expect(view(report)).toContain('Belum dinilai')
  })
  it('shows the empty state without rows', () => {
    const out = view({ data: [], totals: { transactions: 0, revenue: 0, receiptsSent: 0, ratingsReceived: 0, responseRate: 0, starCounts: [0, 0, 0, 0, 0], flaggedCount: 0 } })
    expect(out).toContain('Belum ada data penjualan pada periode ini')
  })
})

describe('RatingsList', () => {
  const rating = {
    id: 'r1', orderId: 'o1', orderNumber: 'ORD-9', outletId: 'x', outletName: 'BSD', salesmanName: 'Rina', stars: 2,
    tags: ['cepat', 'ramah'], comment: 'Lama', flagFast: true, flagSameNetwork: false, businessDate: '2026-11-20', createdAt: '2026-11-20T03:00:00Z',
  } as SalesRating
  it('shows stars, tags, comment, order, outlet and flag chips', () => {
    const out = renderToStaticMarkup(<RatingsList rows={[rating]} loading={false} error={null} />)
    for (const s of ['ORD-9', 'BSD', 'Cepat', 'Ramah', 'Lama', 'Cepat (&lt; 60 detik)', '2026-11-20']) expect(out).toContain(s)
    expect(out).not.toContain('Jaringan sama')
  })
  it('only links receipts for readers who may open transactions', () => {
    const props = { rows: [rating], loading: false, error: null }
    expect(renderToStaticMarkup(<RatingsList {...props} />)).not.toContain('<a ')
    expect(renderToStaticMarkup(<RatingsList {...props} canViewOrders />)).toContain('laporan/transaksi?q=ORD-9')
  })
  it('renders problem tags with the danger style and praise tags without', () => {
    const low = { ...rating, tags: ['lama_menunggu', 'cepat'] } as SalesRating
    const out = renderToStaticMarkup(<RatingsList rows={[low]} loading={false} error={null} />)
    expect(out).toMatch(/<span class="[^"]*text-danger[^"]*">Lama menunggu<\/span>/)
    expect(out).toMatch(/<span class="(?![^"]*text-danger)[^"]*">Cepat<\/span>/)
  })
  it('shows error and empty states', () => {
    expect(renderToStaticMarkup(<RatingsList rows={[]} loading={false} error="boom" />)).toContain('boom')
    expect(renderToStaticMarkup(<RatingsList rows={[]} loading={false} error={null} />)).toContain('Belum ada penilaian')
  })
})
