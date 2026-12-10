import { useState, type ReactNode } from 'react'
import type { PeakHoursReport } from '@mandalika/api'
import { Clock } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { compactRupiah } from '../../lib/axisFormat'
import { exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { MessageStrip } from '../../ui/MessageStrip'
import { Tabs } from '../../ui/Tabs'
import {
  WEEKDAYS, buildPeakGrid, busiest, grandTotal, peakCellMoney, peakFilterSummary, perDayRows, perHourRows, shadeStep, slotLabel,
  toPeakExportRows, type PeakMeasure, type PeakTableRow, type PeakView,
} from './peakHours'

const EXPORT_NAME = 'jam-ramai'
// Five shades of the live brand skin over paper; the busiest step flips to the solid brand surface.
const SHADES = [
  '',
  'color-mix(in srgb, var(--color-brand) 14%, var(--color-paper-0))',
  'color-mix(in srgb, var(--color-brand) 32%, var(--color-paper-0))',
  'color-mix(in srgb, var(--color-brand) 52%, var(--color-paper-0))',
  'color-mix(in srgb, var(--color-brand) 74%, var(--color-paper-0))',
  'var(--color-brand-strong)',
] as const

const MEASURE_TABS: { id: PeakMeasure; label: string }[] = [
  { id: 'transactions', label: 'Transaksi' },
  { id: 'netSales', label: 'Penjualan bersih' },
  { id: 'avgBasket', label: 'Rata-rata keranjang' },
]
const VIEW_TABS: { id: PeakView; label: string }[] = [
  { id: 'perDay', label: 'Rata-rata per hari' },
  { id: 'total', label: 'Total' },
]

const count = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1, style: 'percent' })
const trx = (n: number) => count.format(n)
// Full Rupiah for aria-label/title; the cells themselves show the short form without the Rp prefix.
const fullRupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const rupiah = (n: number | null) => (n === null ? '' : fullRupiah.format(n))
const hourRange = (slot: number) => `${slotLabel(slot)}:00-${slotLabel(slot + 1)}:00`

function cellText(v: number | null, measure: PeakMeasure): string {
  if (v === null) return ''
  return measure === 'transactions' ? trx(v) : peakCellMoney(v)
}

/** Title/aria text carrying all three measures for one cell, in the active view. */
function cellLabel(grids: Record<PeakMeasure, ReturnType<typeof buildPeakGrid>>, weekday: number, slotIndex: number, view: PeakView): string {
  const t = grids.transactions.rows[weekday - 1].cells[slotIndex]
  const n = grids.netSales.rows[weekday - 1].cells[slotIndex]
  const a = grids.avgBasket.rows[weekday - 1].cells[slotIndex]
  const unit = view === 'perDay' ? 'rata-rata per hari' : 'total'
  const slot = grids.transactions.slots[slotIndex]
  return `${WEEKDAYS[weekday - 1]} ${slotLabel(slot)}:00, ${unit}: ${t === null ? '0' : trx(t)} transaksi, penjualan bersih ${rupiah(n ?? 0)}, rata-rata keranjang ${a === null ? '-' : rupiah(a)}`
}

interface HeatmapProps {
  report: PeakHoursReport
  measure: PeakMeasure
  view: PeakView
}

/** Weekday x hour heatmap (CSS grid) with a Total row and column. */
export function PeakHeatmap({ report, measure, view }: HeatmapProps) {
  const g = buildPeakGrid(report, measure, view)
  const grids = {
    transactions: buildPeakGrid(report, 'transactions', view),
    netSales: buildPeakGrid(report, 'netSales', view),
    avgBasket: buildPeakGrid(report, 'avgBasket', view),
  }
  // Flexible columns: ~16 slots plus Total fit a 1440px card; beyond that the min width makes the wrapper scroll.
  const n = g.slots.length
  const template = `5.5rem repeat(${n}, minmax(2.5rem, 1fr)) 4.75rem`
  const minWidth = `${10.25 + n * 2.5 + (n + 1) * 0.25}rem`
  const grand = grandTotal(report, measure, view)
  const head = 'px-1 py-1.5 text-center text-xs font-bold text-ink-700'
  return (
    <div className="overflow-x-auto">
      <div role="table" aria-label="Jam ramai: hari dan jam" style={{ minWidth }}>
        <div role="row" className="grid gap-1" style={{ gridTemplateColumns: template }}>
          <span role="columnheader" className={head}>Hari</span>
          {g.slots.map((s) => <span key={s} role="columnheader" className={head}>{slotLabel(s)}</span>)}
          <span role="columnheader" className={head}>Total</span>
        </div>
        {g.rows.map((row) => (
          <div key={row.weekday} role="row" className="mt-1 grid gap-1" style={{ gridTemplateColumns: template }}>
            <span role="rowheader" className="flex items-center text-sm font-bold text-ink-900">{row.label}</span>
            {row.cells.map((v, i) => {
              const step = shadeStep(v, g.max)
              const label = cellLabel(grids, row.weekday, i, view)
              return (
                <span
                  key={g.slots[i]}
                  role="cell"
                  aria-label={label}
                  title={label}
                  data-shade={step}
                  className={`flex h-9 items-center justify-center rounded-md px-0.5 text-[11px] font-bold ${step === 0 ? 'bg-paper-1' : ''} ${step >= 4 ? 'text-on-brand' : 'text-ink-900'}`}
                  style={step > 0 ? { background: SHADES[step] } : undefined}
                >
                  {cellText(v, measure)}
                </span>
              )
            })}
            <span role="cell" className="flex items-center justify-center text-[11px] font-black text-ink-900">{cellText(row.total, measure)}</span>
          </div>
        ))}
        <div role="row" className="mt-1 grid gap-1 border-t border-paper-2 pt-1" style={{ gridTemplateColumns: template }}>
          <span role="rowheader" className="flex items-center text-sm font-black text-ink-900">Total</span>
          {g.colTotals.map((v, i) => (
            <span key={g.slots[i]} role="cell" className="flex h-8 items-center justify-center text-[11px] font-black text-ink-900">{cellText(v, measure)}</span>
          ))}
          <span role="cell" className="flex items-center justify-center text-[11px] font-black text-ink-900">{cellText(grand, measure)}</span>
        </div>
      </div>
    </div>
  )
}

function tableColumns(first: string): Column<PeakTableRow>[] {
  return [
    { id: 'label', header: first, cell: (r) => <span className="font-bold">{r.label}</span> },
    { id: 'trx', header: 'Transaksi', align: 'right', cell: (r) => trx(r.transactions) },
    { id: 'net', header: 'Penjualan bersih', align: 'right', cell: (r) => <span className="whitespace-nowrap">{compactRupiah(r.netSales)}</span> },
    { id: 'avg', header: 'Rata-rata keranjang', align: 'right', cell: (r) => (r.avgBasket === null ? '-' : compactRupiah(r.avgBasket)) },
    { id: 'share', header: '% penjualan', align: 'right', cell: (r) => (r.share === null ? '-' : percent.format(r.share)) },
  ]
}
const HOUR_COLUMNS = tableColumns('Jam')
const DAY_COLUMNS = tableColumns('Hari')

interface ViewProps {
  report: PeakHoursReport | undefined
  loading: boolean
  error: string | null
  measure: PeakMeasure
  view: PeakView
  onRetry: () => void
  /** The "Hari dan jam" card's title row and selectors; the heatmap joins that card once there is data. */
  cardHeader?: ReactNode
}

const VIEW_HINT: Record<PeakView, string> = {
  perDay: 'Rata-rata per hari untuk seluruh hari dalam rentang.',
  total: 'Total untuk seluruh hari dalam rentang.',
}

/** The Hari dan jam card (selectors + heatmap), the busiest note and the two tables (presentational). */
export function PeakHoursView({ report, loading, error, measure, view, onRetry, cardHeader }: ViewProps) {
  const headerCard = cardHeader ? <Card className="space-y-3 p-4">{cardHeader}</Card> : null
  if (error && !report) {
    return (
      <>
        {headerCard}
        <p role="alert" className="text-sm font-bold text-danger">
          Gagal memuat data. {error} <button type="button" className="underline" onClick={onRetry}>Coba lagi</button>
        </p>
      </>
    )
  }
  if (loading && !report) return <>{headerCard}<p className="text-sm text-ink-700">Memuat…</p></>
  if (!report || report.cells.length === 0) return <>{headerCard}<EmptyState icon={<Clock />} title="Belum ada penjualan pada periode ini" /></>
  const top = busiest(report, view)
  const hasPastMidnight = report.cells.some((c) => c.hourSlot >= 24)
  return (
    <>
      {/* Same position as headerCard in the other branches, so the card (and focus inside it) survives data arriving. */}
      <Card className="space-y-3 p-4">
        {cardHeader}
        <PeakHeatmap report={report} measure={measure} view={view} />
        <p className="text-xs text-ink-700">Jam mengikuti zona waktu masing-masing outlet.</p>
        {hasPastMidnight && <p className="text-xs text-ink-700">24 = lewat tengah malam, masih shift hari itu</p>}
      </Card>
      {error && <p role="alert" className="text-sm font-bold text-danger">Gagal memuat data. Data sebelumnya ditampilkan. {error}</p>}
      {top && (
        <div data-testid="peak-busiest">
          <MessageStrip tone="info">
            Tersibuk: {WEEKDAYS[top.weekday - 1]} {hourRange(top.slot)} - {view === 'perDay' ? 'rata-rata' : 'total'} {trx(top.transactions)} transaksi, {compactRupiah(top.netSales)}
          </MessageStrip>
        </div>
      )}
      <DataTable title="Per jam" titleDescription={VIEW_HINT[view]} caption="Per jam" columns={HOUR_COLUMNS} rows={perHourRows(report, view)} rowKey={(r) => r.label} />
      <DataTable title="Per hari" titleDescription={VIEW_HINT[view]} caption="Per hari" columns={DAY_COLUMNS} rows={perDayRows(report, view)} rowKey={(r) => r.label} />
    </>
  )
}

interface TabProps {
  dateFrom: string
  dateTo: string
  outletId: string
  /** The outlet's name for the export summary; null = all outlets. */
  outletName: string | null
}

/**
 * Laporan > Jam Ramai: sales by weekday x hour. The period (presets, Dari/Sampai) lives in the hub's date card.
 * The hub deliberately does not key this tab: Ukuran/Tampilan are local state and must survive a range or outlet
 * change; the polled query refetches on its deps and drops the old data itself.
 */
export function PeakHoursTab({ dateFrom, dateTo, outletId, outletName }: TabProps) {
  const [measure, setMeasure] = useState<PeakMeasure>('transactions')
  const [view, setView] = useState<PeakView>('perDay')
  // 366 days of aggregation is heavy: poll every 5 minutes, not the 12-second default.
  const rq = usePolledQuery<PeakHoursReport>(
    () => api.getPeakHours({ dateFrom, dateTo, outletId: outletId || undefined }),
    [dateFrom, dateTo, outletId],
    300000,
  )
  const rows = rq.data ? toPeakExportRows(rq.data) : []
  const exportProps = {
    rowCount: rq.data ? rows.length : null,
    filterSummary: peakFilterSummary(dateFrom, dateTo, outletName),
    disabled: !rq.data || rows.length === 0,
  }
  return (
    <div className="space-y-5">
      <PeakHoursView
        report={rq.data}
        loading={rq.loading}
        error={rq.error}
        measure={measure}
        view={view}
        onRetry={() => void rq.refetch()}
        cardHeader={
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-black text-ink-900">Hari dan jam</h3>
              <div className="flex items-center gap-2">
                <ExportButton formats={['csv']} {...exportProps} onExport={() => exportToCSV(rows, EXPORT_NAME)} />
                <ExportButton formats={['xlsx']} {...exportProps} onExport={() => exportToXLSX(rows, EXPORT_NAME)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex h-10 items-center gap-2">
                <p className="text-xs font-bold text-ink-700">Ukuran</p>
                <Tabs value={measure} onChange={setMeasure} tabs={MEASURE_TABS} scope="peak-ukuran" label="Ukuran" />
              </div>
              <div className="flex h-10 items-center gap-2">
                <p className="text-xs font-bold text-ink-700">Tampilan</p>
                <Tabs value={view} onChange={setView} tabs={VIEW_TABS} scope="peak-tampilan" label="Tampilan" />
              </div>
            </div>
            <p className="text-xs text-ink-700">Refund dikurangkan dari jam penjualannya.</p>
          </>
        }
      />
    </div>
  )
}
