import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PeakHoursReport } from '@mandalika/api'
import { PeakHoursView } from './PeakHoursTab'

const cell = (weekday: number, hourSlot: number, transactions: number, netSales: number) => ({ weekday, hourSlot, transactions, netSales })
const report: PeakHoursReport = {
  cells: [cell(1, 9, 1, 50000), cell(6, 19, 8, 6_200_000), cell(5, 24, 1, 30000)],
  weekdayDays: [4, 4, 4, 4, 4, 4, 4],
  transactions: 10,
  netSales: 6_280_000,
}
const view = (r: PeakHoursReport | undefined, v: 'perDay' | 'total' = 'total') =>
  renderToStaticMarkup(<PeakHoursView report={r} loading={false} error={null} measure="transactions" view={v} onRetry={() => {}} />)

describe('PeakHoursView', () => {
  it('renders the busiest line, heatmap rows, slot-24 footnote and both tables', () => {
    const out = view(report)
    expect(out).toContain('Tersibuk: Sabtu 19:00-20:00 - total 8 transaksi, Rp 6,2 jt')
    for (const d of ['Senin', 'Selasa', 'Minggu']) expect(out).toContain(d)
    expect(out).toContain('24 = lewat tengah malam, masih shift hari itu')
    expect(out).toContain('Per jam')
    expect(out).toContain('Per hari')
    expect(out).toContain('% penjualan')
    expect(out).toContain('aria-label="Sabtu 19:00, total: 8 transaksi')
  })
  it('says rata-rata in the per-day view', () => {
    expect(view(report, 'perDay')).toContain('Tersibuk: Sabtu 19:00-20:00 - rata-rata 2 transaksi')
  })
  it('omits the footnote when no slot reaches 24', () => {
    expect(view({ ...report, cells: report.cells.slice(0, 2) })).not.toContain('lewat tengah malam')
  })
  it('shows the empty state without cells', () => {
    expect(view({ ...report, cells: [], transactions: 0, netSales: 0 })).toContain('Belum ada penjualan pada periode ini')
  })
})
