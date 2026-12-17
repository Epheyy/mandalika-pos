import { useState, type ReactNode } from 'react'
import type { PeakHoursReport } from '@mandalika/api'
import { Clock } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Select } from '../../ui/Field'
import { StatTiles } from '../../ui/StatTiles'
import { Tabs } from '../../ui/Tabs'
import { wrapMoney } from '../../ui/wrapMoney'
import { reportRangeLabel } from './chooserGroups'
import { PeakHeatmap } from './PeakHeatmap'
import {
  WEEKDAYS, busiest, grandTotal, peakClockRange, peakFilterSummary, perDayRows, perHourRows,
  toPeakExportRows, type PeakMeasure, type PeakTableRow, type PeakView,
} from './peakHours'

const EXPORT_NAME = 'jam-ramai'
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
const money = (n: number | null) => n === null ? '—' : wrapMoney(BRAND.currency.format(n))
const GROUP_TABS = [{ id: 'day', label: 'Per hari' }, { id: 'hour', label: 'Per jam' }] as const

function Breakdown({ report, view }: { report: PeakHoursReport; view: PeakView }) {
  const [group, setGroup] = useState<'day' | 'hour'>('day')
  const hour = group === 'hour'
  const rows = hour ? perHourRows(report, view) : perDayRows(report, view)
  const columns: Column<PeakTableRow>[] = [
    { id: 'label', header: hour ? 'Jam' : 'Hari', align: hour ? 'right' : 'left', cell: r => (
      <span className="block py-2">
        <span className="font-medium">{hour ? peakClockRange(Number(r.label)) + (Number(r.label) >= 24 ? ' (+1)' : '') : r.label}</span>
        <span className="peak-trx text-xs text-ink-500">{trx(r.transactions)} transaksi</span>
      </span>
    ) },
    { id: 'transactions', header: 'Transaksi', align: 'right', cell: r => trx(r.transactions) },
    { id: 'net', header: 'Penjualan bersih', align: 'right', cell: r => (
      <span className="block py-2">
        {money(r.netSales)}
        <span className="peak-compact text-xs text-ink-500">Keranjang {money(r.avgBasket)}</span>
        {r.share !== null && <span className="peak-share text-xs text-ink-500">{percent.format(r.share)} dari total</span>}
      </span>
    ) },
    { id: 'basket', header: 'Rata-rata keranjang', align: 'right', cell: r => money(r.avgBasket) },
    { id: 'share', header: '% penjualan', align: 'right', cell: r => r.share === null ? '—' : (
      <span className="flex items-center justify-end gap-3">
        <span aria-hidden className="grant-track h-1.5 w-24 overflow-hidden rounded-sm">
          <span className="block h-full bg-brand-strong" style={{ width: r.share * 100 + '%' }} />
        </span>
        <span className="min-w-14">{percent.format(r.share)}</span>
      </span>
    ) },
  ]
  return (
    <div className="peak-breakdown">
      <DataTable title="Rincian penjualan" caption={hour ? 'Per jam' : 'Per hari'} columns={columns} rows={rows}
        rowKey={r => r.label} rowHeight={54}
        titleActions={<Tabs label="Kelompokkan rincian" scope="peak-group" tabs={GROUP_TABS} value={group} onChange={setGroup} />}
        titleDescription={view === 'total' ? 'Total periode' : hour ? 'Rata-rata per hari' : 'Rata-rata tiap hari dalam seminggu'} />
      <p className="mt-2 text-[13px] text-ink-700">
        Persentase dihitung dari total penjualan bersih selama periode ini.
      </p>
    </div>
  )
}

function PeakSummary({ report, view }: { report: PeakHoursReport; view: PeakView }) {
  const top = busiest(report, view)
  const average = view === 'perDay'
  const transactions = grandTotal(report, 'transactions', view)
  const days = report.weekdayDays.reduce((sum, d) => sum + d, 0)
  return (
    <StatTiles label="Ringkasan jam ramai" className="report-summary" columns="grid-cols-2 md:grid-cols-4" tiles={[
      { label: 'Jam tersibuk', value: top ? WEEKDAYS[top.weekday - 1] + ' · ' + peakClockRange(top.slot).slice(0, 5) : '—',
        note: top && <span data-testid="peak-busiest">{top.slot >= 24 && 'Setelah tengah malam · '}{average && 'Rata-rata '}{trx(top.transactions)} transaksi</span> },
      { label: 'Transaksi', value: transactions === null ? '—' : trx(transactions), note: average ? 'Rata-rata per hari' : 'Total ' + days + ' hari' },
      { label: 'Penjualan bersih', value: money(grandTotal(report, 'netSales', view)), note: average ? 'Rata-rata per hari' : 'Total ' + days + ' hari' },
      { label: 'Rata-rata keranjang', value: money(grandTotal(report, 'avgBasket', view)), note: 'Per transaksi' },
    ]} />
  )
}

interface ViewProps {
  report: PeakHoursReport | undefined
  loading: boolean
  error: string | null
  measure: PeakMeasure
  view: PeakView
  onRetry: () => void
  cardHeader?: ReactNode
  scope?: string
}

export function PeakHoursView({ report, loading, error, measure, view, onRetry, cardHeader, scope }: ViewProps) {
  const data = report?.cells.length ? report : undefined
  const late = data?.cells.some(c => c.hourSlot >= 24)
  return <>
    {data && <PeakSummary report={data} view={view} />}
    <Card className="peak-card min-w-0">
      {cardHeader}
      {data ? (
        <div className="space-y-3 px-3 pb-4 pt-3 sm:px-5">
          <PeakHeatmap report={data} measure={measure} view={view} scope={scope} />
          <div role="note" className="space-y-1 text-[13px] text-ink-700">
            <p>Jam mengikuti zona waktu masing-masing outlet. Refund dikurangkan dari jam penjualan asal.</p>
            {late && <p>24 = lewat tengah malam, masih shift hari itu</p>}
          </div>
        </div>
      ) : !error && (loading ? <p role="status" className="p-5 text-sm text-ink-700">Memuat…</p>
        : <EmptyState icon={<Clock />} title="Belum ada penjualan pada periode ini" />)}
      {error && <div role="alert" className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm text-danger">
        Gagal memuat data. {data && 'Data sebelumnya ditampilkan. '}{error}
        <Button variant="secondary" onClick={onRetry}>Coba lagi</Button>
      </div>}
    </Card>
    {data && <Breakdown report={data} view={view} />}
  </>
}

interface TabProps {
  dateFrom: string
  dateTo: string
  outletId: string
  outletName: string | null
  rangeError: string | null
}

// Keep the measure and view across outlet and period changes, even while a date is being edited.
export function PeakHoursTab({ dateFrom, dateTo, outletId, outletName, rangeError }: TabProps) {
  const [measure, setMeasure] = useState<PeakMeasure>('transactions')
  const [view, setView] = useState<PeakView>('perDay')
  const rq = usePolledQuery(
    () => rangeError ? Promise.resolve(undefined) : api.getPeakHours({ dateFrom, dateTo, outletId: outletId || undefined }),
    [dateFrom, dateTo, outletId, rangeError],
    300000,
  )
  if (rangeError) return <p role="alert" data-testid="range-error" className="text-sm text-danger">{rangeError}</p>
  const rows = rq.data ? toPeakExportRows(rq.data) : []
  const exportProps = {
    rowCount: rq.data ? rows.length : null,
    filterSummary: peakFilterSummary(dateFrom, dateTo, outletName),
    disabled: !!rq.error || !rows.length,
  }
  const download = (format: 'csv' | 'xlsx') => format === 'csv' ? exportToCSV(rows, EXPORT_NAME) : exportToXLSX(rows, EXPORT_NAME)
  const scope = (outletName ?? 'Semua outlet') + ' · ' + reportRangeLabel(dateFrom, dateTo)
  return (
    <div className="space-y-4">
      <PeakHoursView report={rq.data} loading={rq.loading} error={rq.error} measure={measure}
        view={view} scope={scope} onRetry={rq.refetch}
        cardHeader={<>
          <div className="flex flex-wrap items-center justify-between gap-3 px-3 pt-4 sm:px-5">
            <div>
              <h2 className="text-base font-semibold">Hari dan jam</h2>
              <p className="mt-1 text-[13px] text-ink-700">
                {outletName ?? 'Semua outlet'}<span className="max-sm:hidden"> · {reportRangeLabel(dateFrom, dateTo)}</span>
              </p>
            </div>
            <div className="hidden items-center gap-2 sm:flex">
              <ExportButton formats={['csv']} {...exportProps} onExport={download} />
              <ExportButton formats={['xlsx']} {...exportProps} onExport={download} />
            </div>
            <div className="peak-export sm:hidden">
              <ExportButton formats={['csv', 'xlsx']} {...exportProps} onExport={download} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-paper-2 px-3 py-3 sm:px-5 lg:pb-0">
            <div className="hidden sm:block">
              <Tabs value={measure} variant="underline" onChange={setMeasure} tabs={MEASURE_TABS} scope="peak-ukuran" label="Ukuran" />
            </div>
            <div className="w-full sm:hidden">
              <Select aria-label="Ukuran" value={measure} onChange={e => setMeasure(e.target.value as PeakMeasure)}>
                {MEASURE_TABS.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </div>
            <Tabs className="peak-view lg:mb-2" value={view} onChange={setView} tabs={VIEW_TABS} scope="peak-tampilan" label="Tampilan" />
          </div>
        </>} />
    </div>
  )
}
