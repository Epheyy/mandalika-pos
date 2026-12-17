import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
const view = (r: PeakHoursReport | undefined, v: 'perDay' | 'total' = 'total', extra: { loading?: boolean; error?: string | null } = {}) =>
  renderToStaticMarkup(<PeakHoursView report={r} loading={extra.loading ?? false} error={extra.error ?? null} measure="transactions" view={v} onRetry={() => {}} />)

describe('PeakHoursView', () => {
  it('renders the busiest line, heatmap rows, slot-24 footnote and both tables', () => {
    const out = view(report)
    expect(out).toContain('Sabtu · 19.00')
    expect(out).toContain('8 transaksi')
    expect(out).toContain('Rp 6.280.000')
    for (const d of ['Senin', 'Selasa', 'Minggu']) expect(out).toContain(d)
    expect(out).toContain('24 = lewat tengah malam, masih shift hari itu')
    expect(out).toContain('Per jam')
    expect(out).toContain('Per hari')
    expect(out).toContain('% penjualan')
    expect(out).toContain('aria-label="Sabtu 19:00, total: 8 transaksi')
  })
  it('says rata-rata in the per-day view', () => {
    expect(view(report, 'perDay')).toContain('Rata-rata 2 transaksi')
  })
  it('omits the footnote when no slot reaches 24', () => {
    expect(view({ ...report, cells: report.cells.slice(0, 2) })).not.toContain('lewat tengah malam')
  })
  it('adds the outlet time-zone footnote under the heatmap', () => {
    expect(view(report)).toContain('Jam mengikuti zona waktu masing-masing outlet.')
  })
  it('keeps the busiest hour above the grid and the explanatory note non-live', () => {
    const out = renderToStaticMarkup(
      <PeakHoursView report={report} loading={false} error={null} measure="transactions" view="total" onRetry={() => {}} cardHeader={<h3>Hari dan jam</h3>} />,
    )
    expect(out).toContain('data-testid="peak-busiest"')
    expect(out).toContain('role="note"')
    expect(out).not.toContain('aria-live')
    expect(out.indexOf('Hari dan jam')).toBeLessThan(out.indexOf('Jam ramai: hari dan jam'))
    expect(out.indexOf('Jam tersibuk')).toBeLessThan(out.indexOf('Jam ramai: hari dan jam'))
  })
  it('keeps the Hari dan jam card ahead of the stale-data alert so it is not remounted when data lands', () => {
    const out = renderToStaticMarkup(
      <PeakHoursView report={report} loading={false} error="timeout" measure="transactions" view="total" onRetry={() => {}} cardHeader={<h3>Hari dan jam</h3>} />,
    )
    expect(out.indexOf('Hari dan jam')).toBeLessThan(out.indexOf('Data sebelumnya ditampilkan'))
  })
  it('keeps the card header above the loading text', () => {
    const out = renderToStaticMarkup(
      <PeakHoursView report={undefined} loading error={null} measure="transactions" view="total" onRetry={() => {}} cardHeader={<h3>Hari dan jam</h3>} />,
    )
    expect(out.indexOf('Hari dan jam')).toBeLessThan(out.indexOf('Memuat'))
  })
  it('follows Tampilan in the table hints', () => {
    expect(view(report, 'perDay')).toContain('Rata-rata tiap hari dalam seminggu')
    expect(view(report, 'total')).toContain('Total periode')
  })
  it('gives occupied hours a detail action, with a single keyboard entry point at the peak', () => {
    const out = view(report)
    expect(out.match(/data-peak-slot=/g)).toHaveLength(3)
    expect(out).toMatch(/data-peak-slot="slot-6-19"[^>]+tabindex="0"/i)
    expect(out).toMatch(/data-peak-slot="slot-5-24"[^>]+tabindex="-1"/i)
    expect(out).not.toContain('data-peak-slot="slot-1-10"')
  })
  it('labels the daily average and basket aggregates separately from totals', () => {
    const render = (measure: 'avgBasket' | 'netSales') => renderToStaticMarkup(
      <PeakHoursView report={report} loading={false} error={null} measure={measure} view="perDay" onRetry={() => {}} />,
    )
    expect(render('netSales')).toContain('scope="col">Rata-rata</th>')
    expect(render('avgBasket')).toContain('scope="col">Keranjang</th>')
  })
  it('shows the loading state', () => {
    const out = view(undefined, 'total', { loading: true })
    expect(out).toContain('Memuat')
    expect(out).not.toContain('Jam ramai: hari dan jam')
  })
  it('shows the error state with a retry button', () => {
    const out = view(undefined, 'total', { error: 'timeout' })
    expect(out).toContain('role="alert"')
    expect(out).toContain('Gagal memuat data. timeout')
    expect(out).toContain('Coba lagi')
  })
  it('shows the empty state without cells', () => {
    expect(view({ ...report, cells: [], transactions: 0, netSales: 0 })).toContain('Belum ada penjualan pada periode ini')
  })
})

// No DOM harness in this package (render tests use react-dom/server), so a rerender cannot be driven here. The tab
// keeps Ukuran/Tampilan in local state and usePolledQuery refetches on its deps, so the hub must not key (remount) it.
describe('Reports hub wiring', () => {
  it('mounts PeakHoursTab without a remount key', () => {
    const src = readFileSync(resolve(__dirname, '../Reports.tsx'), 'utf8')
    const open = src.indexOf('<PeakHoursTab')
    expect(open).toBeGreaterThan(-1)
    expect(src.slice(open, src.indexOf('/>', open))).not.toMatch(/\bkey=/)
  })
})
