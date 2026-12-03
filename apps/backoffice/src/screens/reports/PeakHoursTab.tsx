import { useState } from 'react'
import type { PeakHoursReport } from '@mandalika/api'
import { Clock } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { compactRupiah } from '../../lib/axisFormat'
import { localDay } from '../../lib/businessDay'
import { exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Select } from '../../ui/Field'
import { Tabs } from '../../ui/Tabs'
import {
  WEEKDAYS, buildPeakGrid, busiest, grandTotal, peakPresetOf, peakPresetRange, perDayRows, perHourRows, shadeStep, slotLabel,
  toPeakExportRows, type PeakMeasure, type PeakPreset, type PeakTableRow, type PeakView,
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

const PRESET_LABEL: Record<PeakPreset, string> = {
  '7-hari': '7 hari terakhir',
  '4-minggu': '4 minggu terakhir',
  'bulan-ini': 'Bulan ini',
  'bulan-lalu': 'Bulan lalu',
  pilih: 'Pilih sendiri',
}
const PRESET_ORDER: PeakPreset[] = ['7-hari', '4-minggu', 'bulan-ini', 'bulan-lalu', 'pilih']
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
const rupiah = (n: number | null) => (n === null ? '' : compactRupiah(n))
const hourRange = (slot: number) => `${slotLabel(slot)}:00-${slotLabel(slot + 1)}:00`

function cellText(v: number | null, measure: PeakMeasure): string {
  if (v === null) return ''
  return measure === 'transactions' ? trx(v) : compactRupiah(v)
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
  const template = `5.5rem repeat(${g.slots.length}, minmax(3rem, 1fr)) 4.75rem`
  const grand = grandTotal(report, measure, view)
  const head = 'px-1 py-1.5 text-center text-xs font-bold text-ink-700'
  return (
    <div className="overflow-x-auto">
      <div role="table" aria-label="Jam ramai: hari dan jam" className="min-w-max">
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
                  className={`flex h-9 items-center justify-center rounded-md px-0.5 text-[11px] font-bold ${step === 0 ? 'bg-paper-1' : ''} ${step === 5 ? 'text-on-brand' : 'text-ink-900'}`}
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
}

/** Busiest line, heatmap and the two tables (presentational). */
export function PeakHoursView({ report, loading, error, measure, view, onRetry }: ViewProps) {
  if (error && !report) {
    return (
      <p role="alert" className="text-sm font-bold text-danger">
        Gagal memuat data. {error} <button type="button" className="underline" onClick={onRetry}>Coba lagi</button>
      </p>
    )
  }
  if (loading && !report) return <p className="text-sm text-ink-700">Memuat…</p>
  if (!report || report.cells.length === 0) return <EmptyState icon={<Clock />} title="Belum ada penjualan pada periode ini" />
  const top = busiest(report, view)
  const hasPastMidnight = report.cells.some((c) => c.hourSlot >= 24)
  return (
    <>
      {error && <p role="alert" className="text-sm font-bold text-danger">Gagal memuat data. Data sebelumnya ditampilkan. {error}</p>}
      {top && (
        <p className="text-base font-black text-ink-900" data-testid="peak-busiest">
          Tersibuk: {WEEKDAYS[top.weekday - 1]} {hourRange(top.slot)} - {view === 'perDay' ? 'rata-rata' : 'total'} {trx(top.transactions)} transaksi, {compactRupiah(top.netSales)}
        </p>
      )}
      <Card className="space-y-3 p-4">
        <PeakHeatmap report={report} measure={measure} view={view} />
        {hasPastMidnight && <p className="text-xs text-ink-700">24 = lewat tengah malam, masih shift hari itu</p>}
      </Card>
      <h3 className="text-base font-black text-ink-900">Per jam</h3>
      <DataTable caption="Per jam" columns={HOUR_COLUMNS} rows={perHourRows(report, view)} rowKey={(r) => r.label} />
      <h3 className="text-base font-black text-ink-900">Per hari</h3>
      <DataTable caption="Per hari" columns={DAY_COLUMNS} rows={perDayRows(report, view)} rowKey={(r) => r.label} />
    </>
  )
}

interface TabProps {
  dateFrom: string
  dateTo: string
  outletId: string
  onPickRange: (from: string, to: string) => void
}

/** Laporan > Jam Ramai (remounted by the hub on date/outlet change): sales by weekday x hour. */
export function PeakHoursTab({ dateFrom, dateTo, outletId, onPickRange }: TabProps) {
  const [measure, setMeasure] = useState<PeakMeasure>('transactions')
  const [view, setView] = useState<PeakView>('perDay')
  const [today] = useState(() => localDay())
  // 366 days of aggregation is heavy: poll every 5 minutes, not the 12-second default.
  const rq = usePolledQuery<PeakHoursReport>(
    () => api.getPeakHours({ dateFrom, dateTo, outletId: outletId || undefined }),
    [dateFrom, dateTo, outletId],
    300000,
  )
  const preset = peakPresetOf(dateFrom, dateTo, today)
  const rows = rq.data ? toPeakExportRows(rq.data) : []
  const exportProps = {
    rowCount: rq.data ? rows.length : null,
    filterSummary: [`${dateFrom} sampai ${dateTo}`],
    disabled: !rq.data || rows.length === 0,
  }
  return (
    <div className="space-y-5">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Periode"
            value={preset}
            onChange={(e) => {
              const next = e.target.value as PeakPreset
              if (next === 'pilih') return
              const r = peakPresetRange(next, today)
              onPickRange(r.from, r.to)
            }}
            className="w-auto"
          >
            {PRESET_ORDER.map((p) => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}
          </Select>
          <div className="space-y-1">
            <p className="text-xs font-bold text-ink-700">Ukuran</p>
            <Tabs value={measure} onChange={setMeasure} tabs={MEASURE_TABS} scope="peak-ukuran" label="Ukuran" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-ink-700">Tampilan</p>
            <Tabs value={view} onChange={setView} tabs={VIEW_TABS} scope="peak-tampilan" label="Tampilan" />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ExportButton formats={['csv']} {...exportProps} onExport={() => exportToCSV(rows, EXPORT_NAME)} />
            <ExportButton formats={['xlsx']} {...exportProps} onExport={() => exportToXLSX(rows, EXPORT_NAME)} />
          </div>
        </div>
        <p className="text-xs text-ink-700">Refund dikurangkan dari jam penjualannya.</p>
      </Card>
      <PeakHoursView report={rq.data} loading={rq.loading} error={rq.error} measure={measure} view={view} onRetry={() => void rq.refetch()} />
    </div>
  )
}
