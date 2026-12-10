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
  it('adds the outlet time-zone footnote under the heatmap', () => {
    expect(view(report)).toContain('Jam mengikuti zona waktu masing-masing outlet.')
  })
  it('shows the busiest line as an info strip after the Hari dan jam card, without a live role', () => {
    const out = renderToStaticMarkup(
      <PeakHoursView report={report} loading={false} error={null} measure="transactions" view="total" onRetry={() => {}} cardHeader={<h3>Hari dan jam</h3>} />,
    )
    expect(out).toContain('data-testid="peak-busiest"')
    expect(out).toContain('role="note"')
    expect(out).not.toContain('aria-live')
    expect(out.indexOf('Hari dan jam')).toBeLessThan(out.indexOf('Jam ramai: hari dan jam'))
    expect(out.indexOf('Jam ramai: hari dan jam')).toBeLessThan(out.indexOf('Tersibuk:'))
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
    expect(view(report, 'perDay')).toContain('Rata-rata per hari untuk seluruh hari dalam rentang.')
    expect(view(report, 'total')).toContain('Total untuk seluruh hari dalam rentang.')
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
