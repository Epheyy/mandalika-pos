import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MovementLedgerSummaryRow, MovementLedgerTotals } from '@mandalika/api'
import { MovementSummaryTable } from './MovementSummary'
import { BUCKET_COLUMNS, bucketsDiff, formatSigned } from './pergerakanBuckets'

const noop = () => {}
const row: MovementLedgerSummaryRow = {
  productId: 'p1', productName: 'Melati', variantSize: '50 ml', sku: 'M-50', opening: 10,
  buckets: { masuk: 5, penjualan: -4, refund: 1, transfer: 0, penyesuaian: -2, hadiah: 0 },
  masukGaransi: 0, inByKind: {}, outByKind: {}, closing: 10,
}
const totals: MovementLedgerTotals = {
  opening: 60, buckets: { masuk: 8, penjualan: -6, refund: 1, transfer: 0, penyesuaian: -3, hadiah: -1 }, masukGaransi: 3, closing: 59,
}

const render = (t: MovementLedgerTotals | undefined) =>
  renderToStaticMarkup(<MovementSummaryTable rows={[row]} totals={t} loading={false} error={null} onRetry={noop} onRowClick={noop} footer={null} />)
const tfoot = (html: string) => html.match(/<tfoot>[\s\S]*<\/tfoot>/)?.[0] ?? ''

describe('Pergerakan Total row', () => {
  it('renders every bucket as formatSigned of the totals, with opening and closing', () => {
    const foot = tfoot(render(totals))
    expect(foot).toContain('Total')
    for (const c of BUCKET_COLUMNS) expect(foot).toContain(`>${formatSigned(totals.buckets[c.key])}<`)
    expect(foot).toContain('>60<')
    expect(foot).toContain('>59<')
    expect(foot).toContain('Sesuai')
  })

  it('flags a total that does not add up, like a data row', () => {
    const bad = { ...totals, closing: 61 }
    expect(bucketsDiff(bad)).toBe(2)
    expect(tfoot(render(bad))).toContain('Selisih +2 unit')
  })

  it('is hidden when the response has no totals (older backend)', () => {
    const html = render(undefined)
    expect(html).not.toContain('<tfoot')
    expect(html).toContain('Melati')
  })
})
