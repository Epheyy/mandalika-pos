import { useEffect, useState } from 'react'
import type { SalesPerformanceReport, SalesPerformanceRow as Row } from '@mandalika/api'
import { ChevronDown, ChevronRight, Info, Star } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { useListState } from '../../lib/router/useListState'
import { Avatar } from '../../ui/Avatar'
import { Badge } from '../../ui/Badge'
import { DataTable, type Column, type SortState } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Input, ListSearch, Select } from '../../ui/Field'
import { StatTiles } from '../../ui/StatTiles'
import { wrapMoney } from '../../ui/wrapMoney'
import { ReportDateFilters } from './ReportDateFilters'
import { ReportPager } from './ReportPager'
import { SalesRatingsPanel } from './SalesRatingsPanel'
import { PAGE_ONLY_SCHEMA, dateRangeError, dayToQuery, pageOf, pageToClamp } from './reportFilters'
import {
  FLAG_HINT, RATING_FILTERS, avgText, filterSalesReport, monthOfDay, monthRange, percentText,
  ratingsSalesmanFilter, salesCsvRow, salesmanLabel, sortSalesRows,
} from './salesPerformance'

export { RatingsList } from './SalesRatingsPanel'

const LIMIT = 50
const SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  sales: { key: 'sales', default: '' },
  penilaian: { key: 'penilaian', default: '' },
  hal: PAGE_ONLY_SCHEMA.hal,
}

const count = (n: number) => n.toLocaleString('id-ID')
const money = (n: number) => wrapMoney(BRAND.currency.format(n))
const rangeError = (from: string, to: string) => from && to ? dateRangeError(from, to) : 'Isi tanggal awal dan akhir.'
const fullMonth = (from: string, to: string) => {
  const ym = monthOfDay(from)
  const month = monthRange(ym)
  return month?.from === from && month.to === to ? ym : ''
}

function SalesCell({ row }: { row: Row }) {
  const name = salesmanLabel(row)
  const comment = row.latestComments[0]?.comment
  const preview = comment && Array.from(comment)
  return (
    <span className="flex items-center gap-3 py-2">
      <Avatar user={{ displayName: name }} className="sales-avatar size-9 bg-paper-1 text-[13px] text-brand-strong" />
      <span className="min-w-0">
        <span className="block font-semibold text-brand-strong">{name}</span>
        {preview && <span title={comment} className="sales-comment mt-0.5 block max-w-56 text-xs text-ink-500">
          {preview.length > 64 ? preview.slice(0, 64).join('') + '…' : comment}
        </span>}
        <span className="trx-compact mt-1 text-xs text-ink-500">{count(row.transactions)} transaksi</span>
      </span>
    </span>
  )
}

const COLUMNS: Column<Row>[] = [
  { id: 'sales', header: 'Sales', sortKey: 'sales', cell: r => <SalesCell row={r} /> },
  { id: 'trx', header: 'Transaksi', sortKey: 'transactions', align: 'right', cell: r => count(r.transactions) },
  { id: 'sent', header: 'Struk terkirim', sortKey: 'receiptsSent', align: 'right', cell: r => count(r.receiptsSent) },
  { id: 'rate', header: 'Respons', sortKey: 'responseRate', align: 'right', cell: r => r.receiptsSent ? (
    <span className="flex items-center justify-end gap-2">
      <span className="grant-track h-1.5 w-16 overflow-hidden rounded-sm" aria-hidden>
        <span className="block h-full bg-brand-strong" style={{ width: percentText(r.responseRate) }} />
      </span>
      <span className="min-w-10">{percentText(r.responseRate)}</span>
    </span>
  ) : '—' },
  { id: 'flag', header: 'Ditandai', sortKey: 'flaggedCount', align: 'right', cell: r => r.flaggedCount
    ? <span title={FLAG_HINT}><Badge tone="warning">{count(r.flaggedCount)}</Badge></span> : <span className="text-ink-500">0</span> },
  { id: 'avg', header: 'Penilaian', sortKey: 'avgStars', align: 'right', cell: r => r.avgStars == null
    ? <span className="text-xs text-ink-500">Belum dinilai</span>
    : <span className="inline-flex items-center gap-1 font-medium">
      <Star size={14} className="fill-current text-warn-strong" aria-hidden />
      {avgText(r.avgStars)} <span className="text-xs text-ink-500">({count(r.ratingsReceived)})</span>
    </span> },
  { id: 'rev', header: 'Penjualan bersih', sortKey: 'revenue', align: 'right', cell: r => (
    <span className="flex items-center justify-end gap-2 font-semibold">
      <span className={r.revenue < 0 ? 'text-danger' : ''}>{money(r.revenue)}</span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-brand-strong" />
    </span>
  ) },
]

interface ViewProps {
  report: SalesPerformanceReport | undefined
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpen: (row: Row) => void
  selected?: string | null
  filtered?: boolean
  exportLabels?: string[]
}

export function SalesPerformanceView({ report, loading, error, onRetry, onOpen, selected, filtered, exportLabels = [] }: ViewProps) {
  const [state, setState] = useListState(SCHEMA)
  const [sort, setSort] = useState<SortState>({ key: 'revenue', dir: 'desc' })
  const t = report?.totals
  const rows = sortSalesRows(report?.data ?? [], sort.key, sort.dir)
  const page = pageOf(state.hal)
  useEffect(() => {
    const target = pageToClamp(page, rows.length, LIMIT)
    if (report && !error && target !== null) setState({ hal: target }, { replace: true })
  }, [report, error, rows.length, page, setState])

  return <>
    <StatTiles label="Ringkasan" className="report-summary" columns="grid-cols-2 md:grid-cols-4" tiles={[
      { label: 'Penjualan bersih', value: t ? money(t.revenue) : '—', negative: !!t && t.revenue < 0, note: t && 'Setelah refund' },
      { label: 'Transaksi', value: t ? count(t.transactions) : '—', note: t && count(t.receiptsSent) + ' struk terkirim' },
      { label: 'Tingkat respons', value: t?.receiptsSent ? percentText(t.responseRate) : '—', note: t && count(t.ratingsReceived) + ' penilaian' },
      { label: 'Rata-rata bintang', value: t?.avgStars == null ? '—' : avgText(t.avgStars) + ' / 5',
        note: t && count(t.flaggedCount) + ' penilaian ditandai' },
    ]} />
    <details className="group text-[13px] text-ink-700">
      <summary className="flex cursor-pointer items-center gap-2 text-brand-strong max-lg:min-h-11">
        <Info size={16} aria-hidden />Cara membaca laporan<ChevronDown size={15} className="group-open:rotate-180" aria-hidden />
      </summary>
      <div className="mt-2 max-w-4xl space-y-1 leading-relaxed">
        <p>Penjualan bersih dihitung dari penjualan pada periode ini dikurangi refund yang diproses pada periode yang sama. Nilainya bisa negatif jika refund melebihi penjualan.</p>
        <p>Transaksi mencakup penjualan selesai dan refund sebagian. Respons dihitung dari jumlah penilaian dibagi jumlah struk terkirim. Angka dalam kurung menunjukkan jumlah penilaian.</p>
        <p>Filter penilaian memilih anggota tim. Ringkasan mencakup seluruh penilaian mereka, termasuk yang tidak ditandai.</p>
        <p>{FLAG_HINT}</p>
      </div>
    </details>
    <div className="trx-table">
      <DataTable title="Performa sales" caption="Performa sales" titleCount={report ? rows.length : undefined}
        columns={COLUMNS} rows={rows.slice((page - 1) * LIMIT, page * LIMIT)} rowKey={ratingsSalesmanFilter}
        rowHeight={70} selectedKey={selected} onRowClick={onOpen} sort={sort}
        onSortChange={next => { setSort(next); if (page !== 1) setState({ hal: 1 }) }}
        loading={loading && !report} onRetry={onRetry}
        error={error ? 'Gagal memuat performa sales. ' + (report ? 'Data sebelumnya masih ditampilkan. ' : '') + error : null}
        empty={<EmptyState icon={<Star />} title={filtered ? 'Tidak ada sales yang sesuai dengan filter' : 'Belum ada data penjualan pada periode ini'} />}
        titleActions={<ExportButton rowCount={report ? rows.length : null} filterSummary={exportLabels}
          disabled={loading || !!error} onExport={() => exportToCSV(rows.map(salesCsvRow), buildExportName('performa-sales', exportLabels))} />}
        footer={rows.length > LIMIT
          ? <ReportPager page={page} total={rows.length} limit={LIMIT} onChange={hal => setState({ hal })} />
          : undefined}
      />
    </div>
  </>
}

interface TabProps {
  dateFrom: string
  dateTo: string
  today: string
  outletId: string
  scope: string
  canViewOrders: boolean
}

export function SalesPerformanceTab({ dateFrom, dateTo, today, outletId, scope, canViewOrders }: TabProps) {
  const [state, setState] = useListState(SCHEMA)
  const query = state.sales
  const rating = RATING_FILTERS.find(f => f.value === state.penilaian) ?? RATING_FILTERS[0]
  const applied = [query.trim(), rating.value && rating.label].filter(Boolean)
  const invalid = rangeError(dateFrom, dateTo)

  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter performa sales" validateRange={rangeError}
        value={{ dateFrom, dateTo, query, rating: rating.value }}
        reset={{ dateFrom: today, dateTo: today, query: '', rating: '' }}
        summary={applied}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          sales: v.query, penilaian: v.rating, hal: 1,
        }, { replace: v.query !== query || v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <div className="relative group">
            <Input type="month" label="Bulan penuh" value={fullMonth(v.dateFrom, v.dateTo)}
              onChange={e => {
                const range = monthRange(e.target.value)
                if (range) set({ ...v, dateFrom: range.from, dateTo: range.to })
              }} />
            {!fullMonth(v.dateFrom, v.dateTo) && <span aria-hidden
              className="pointer-events-none absolute bottom-px left-2 right-10 flex h-[38px] items-center bg-white pl-1 text-sm text-ink-500 group-focus-within:hidden max-lg:h-[42px]">
              Pilih bulan
            </span>}
          </div>
          <ListSearch showLabel label="Cari sales" placeholder="Nama sales" value={v.query} onChange={query => set({ ...v, query })} />
          <Select label="Penilaian" value={v.rating} onChange={e => set({ ...v, rating: e.target.value })}>
            {RATING_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </Select>
        </>}
        extra={() => <p className="text-[13px] text-ink-700 max-lg:mt-4">{scope} · Berdasarkan hari bisnis tiap outlet</p>}
      />
      {invalid ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{invalid}</p> : (
        <SalesResults key={JSON.stringify([outletId, dateFrom, dateTo])} dateFrom={dateFrom} dateTo={dateTo}
          outletId={outletId} scope={scope} canViewOrders={canViewOrders}
          query={query} rating={rating.value} applied={applied} />
      )}
    </div>
  )
}

interface ResultsProps extends Omit<TabProps, 'today'> {
  query: string
  rating: string
  applied: string[]
}

function SalesResults({ dateFrom, dateTo, outletId, scope, canViewOrders, query, rating, applied }: ResultsProps) {
  const [selected, setSelected] = useState<string | null>(null)
  const rq = usePolledQuery(() => api.getSalesPerformance({ dateFrom, dateTo, outletId: outletId || undefined }), [])
  const report = rq.data && filterSalesReport(rq.data, query, rating)
  const current = selected && report?.data.find(r => ratingsSalesmanFilter(r) === selected)
  if (selected && !current) setSelected(null)
  return <>
    <SalesPerformanceView report={report} loading={rq.loading} error={rq.error} onRetry={rq.refetch}
      onOpen={r => setSelected(ratingsSalesmanFilter(r))} selected={selected} filtered={!!applied.length}
      exportLabels={[scope, dateFrom, dateTo, ...applied]} />
    {current && <SalesRatingsPanel row={current} dateFrom={dateFrom} dateTo={dateTo} outletId={outletId}
      scope={scope} canViewOrders={canViewOrders} onClose={() => setSelected(null)} />}
  </>
}
