import type { SalesPerformanceReport, SalesPerformanceRow, SalesRating } from '@mandalika/api'

/** Page size of the rating drill-down (fixed, like the other report pagers). */
export const RATINGS_PAGE_SIZE = 20

export const RATING_TAG_LABELS: Record<string, string> = {
  ramah: 'Ramah',
  membantu: 'Membantu',
  paham_produk: 'Paham produk',
  cepat: 'Cepat',
  kurang_ramah: 'Kurang ramah',
  kurang_membantu: 'Kurang membantu',
  kurang_paham_produk: 'Kurang paham produk',
  lama_menunggu: 'Lama menunggu',
  produk_tidak_sesuai: 'Produk tidak sesuai',
}

/** Tags a customer can pick at 1-3 stars (problems, not praise). */
const PROBLEM_TAGS: ReadonlySet<string> = new Set([
  'kurang_ramah', 'kurang_membantu', 'kurang_paham_produk', 'lama_menunggu', 'produk_tidak_sesuai',
])

export const isProblemTag = (code: string): boolean => PROBLEM_TAGS.has(code)

/** Label of a tag code: the server's current label when sent (Halaman Struk Digital), else the built-in map; an unknown code is shown as it came. */
export const ratingTagLabel = (code: string, labels?: Readonly<Record<string, string>>): string =>
  labels?.[code] || RATING_TAG_LABELS[code] || code

export const FLAG_HINT =
  'Dinilai < 60 detik setelah struk dikirim atau dari jaringan yang sama dengan tablet. Tanda ini perlu ditinjau.'

/** "2026-11" for a YYYY-MM-DD day, '' when it is not one. */
export function monthOfDay(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(0, 7) : ''
}

/** First and last day of a YYYY-MM month (null for anything else). */
export function monthRange(ym: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym)
  if (!m) return null
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` }
}

/** 0.4286 -> "43%". */
export const percentText = (rate: number): string => `${Math.round((Number.isFinite(rate) ? rate : 0) * 100)}%`

/** 4.256 -> "4,3"; absent (no ratings) -> "-". */
export function avgText(avg: number | undefined | null): string {
  if (avg == null || !Number.isFinite(avg)) return '-'
  return avg.toFixed(1).replace('.', ',')
}

/** Share of each star level (index 0 = 1 star) as whole-number widths; all 0 when nothing was rated. */
export function starShares(counts: readonly number[]): number[] {
  const five = Array.from({ length: 5 }, (_, i) => Math.max(0, counts[i] ?? 0))
  const total = five.reduce((a, b) => a + b, 0)
  return total === 0 ? five.map(() => 0) : five.map((c) => (c / total) * 100)
}

export const salesmanLabel = (r: Pick<SalesPerformanceRow, 'salesmanId' | 'salesmanName'>): string =>
  r.salesmanId ? r.salesmanName : 'Tanpa sales'

/** The `salesmanId` filter of listSalesRatings for a report row: a uuid, or "none" for the Tanpa sales row. */
export const ratingsSalesmanFilter = (r: Pick<SalesPerformanceRow, 'salesmanId'>): string => r.salesmanId ?? 'none'

export function ratingsParams(o: {
  dateFrom: string; dateTo: string; outletId: string; salesmanId: string; flaggedOnly: boolean; page: number
}): Record<string, string | number | boolean> {
  const p: Record<string, string | number | boolean> = {
    dateFrom: o.dateFrom, dateTo: o.dateTo, salesmanId: o.salesmanId, page: o.page, limit: RATINGS_PAGE_SIZE,
  }
  if (o.outletId) p.outletId = o.outletId
  if (o.flaggedOnly) p.flaggedOnly = true
  return p
}

/** Flag chips of one rating, in a stable order. */
export function ratingFlags(r: Pick<SalesRating, 'flagFast' | 'flagSameNetwork'>): string[] {
  return [r.flagFast ? 'Cepat (< 60 detik)' : '', r.flagSameNetwork ? 'Jaringan sama' : ''].filter(Boolean)
}

export const RATING_FILTERS = [
  { value: '', label: 'Semua penilaian' },
  { value: 'ditandai', label: 'Ada yang ditandai' },
  { value: 'dinilai', label: 'Sudah dinilai' },
  { value: 'belum', label: 'Belum dinilai' },
]

/** A filter selects whole salespeople. Recompute the two rates from counts, never by averaging percentages. */
export function filterSalesReport(report: SalesPerformanceReport, search: string, rating: string): SalesPerformanceReport {
  const name = search.trim().toLowerCase()
  if (!name && !rating) return report
  const data = report.data.filter(r => {
    if (!salesmanLabel(r).toLowerCase().includes(name)) return false
    if (rating === 'ditandai') return r.flaggedCount > 0
    if (rating === 'belum') return r.ratingsReceived === 0
    if (rating === 'dinilai') return r.ratingsReceived > 0
    return true
  })
  const totals: SalesPerformanceReport['totals'] = {
    transactions: 0, revenue: 0, receiptsSent: 0, ratingsReceived: 0, flaggedCount: 0, responseRate: 0, starCounts: [0, 0, 0, 0, 0],
  }
  for (const r of data) {
    totals.transactions += r.transactions
    totals.revenue += r.revenue
    totals.receiptsSent += r.receiptsSent
    totals.ratingsReceived += r.ratingsReceived
    totals.flaggedCount += r.flaggedCount
    totals.starCounts.forEach((_, i) => { totals.starCounts[i] += r.starCounts[i] ?? 0 })
  }
  if (totals.receiptsSent) totals.responseRate = Math.min(1, totals.ratingsReceived / totals.receiptsSent)
  if (totals.ratingsReceived) totals.avgStars = totals.starCounts.reduce((n, count, i) => n + count * (i + 1), 0) / totals.ratingsReceived
  return { data, totals }
}

export function sortSalesRows(rows: readonly SalesPerformanceRow[], key: string, dir: 'asc' | 'desc') {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (key === 'sales') return sign * salesmanLabel(a).localeCompare(salesmanLabel(b), 'id')
    const field = key === 'transactions' || key === 'receiptsSent' || key === 'flaggedCount' || key === 'responseRate' || key === 'avgStars' ? key : 'revenue'
    const x = field === 'responseRate' && !a.receiptsSent ? undefined : a[field]
    const y = field === 'responseRate' && !b.receiptsSent ? undefined : b[field]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return sign * (x - y)
  })
}

export function salesCsvRow(row: SalesPerformanceRow) {
  return {
    Sales: salesmanLabel(row), 'Penjualan bersih (Rp)': row.revenue, Transaksi: row.transactions,
    'Struk terkirim': row.receiptsSent, Penilaian: row.ratingsReceived, 'Respons (%)': row.receiptsSent ? Math.round(row.responseRate * 100) : '',
    'Rata-rata bintang': row.avgStars == null ? '' : Number(row.avgStars.toFixed(1)), Ditandai: row.flaggedCount,
    ...Object.fromEntries(row.starCounts.map((n, i) => [String(i + 1) + ' bintang', n])),
  }
}
