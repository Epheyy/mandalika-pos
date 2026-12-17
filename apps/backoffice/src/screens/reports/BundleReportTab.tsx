import { useEffect, useState } from 'react'
import { ChevronRight, Package } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { useListState } from '../../lib/router/useListState'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { ListSearch, Select } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { StatTiles } from '../../ui/StatTiles'
import { wrapMoney } from '../../ui/wrapMoney'
import {
  bundleCsvRow, bundleLineText, bundleReportParams, filterBundles, sizeText, sumBundleRows,
  type BundleReport, type BundleReportRow as Row,
} from './bundleReport'
import { ReportDateFilters } from './ReportDateFilters'
import { ReportPager } from './ReportPager'
import { PAGE_ONLY_SCHEMA, dateRangeError, dayToQuery, pageOf, pageToClamp } from './reportFilters'

const LIMIT = 50
const SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  aroma: { key: 'aroma', default: '' },
  lini: { key: 'lini', default: '' },
  ukuran: { key: 'ukuran', default: '' },
  hal: PAGE_ONLY_SCHEMA.hal,
}
const money = (n: number) => wrapMoney(BRAND.currency.format(n))
const count = (n: number) => n.toLocaleString('id-ID')
const rowKey = (r: Row) => JSON.stringify([r.productId, r.line, r.size])
const variant = (r: Row) => [bundleLineText(r), sizeText(r)].join(' · ')

function revenueShare(r: Row, total: number) {
  if (total <= 0) return '—'
  return (r.revenue / total).toLocaleString('id-ID', { style: 'percent', maximumFractionDigits: 1 })
}

function columns(total: number): Column<Row>[] {
  return [
    { id: 'aroma', header: 'Aroma', cell: r => (
      <span className="block py-2">
        <span className="block font-semibold text-brand-strong">{r.productName}</span>
        <span className="trx-compact mt-1 text-xs text-ink-500">{variant(r)}</span>
      </span>
    ) },
    { id: 'lini', header: 'Lini', cell: r => <>{bundleLineText(r)}<span className="bundle-size text-xs text-ink-500">{sizeText(r)}</span></> },
    { id: 'ukuran', header: 'Ukuran', align: 'right', cell: r => sizeText(r) },
    { id: 'diskon', header: 'Diskon', align: 'right', cell: r => money(r.discount) },
    { id: 'porsi', header: 'Porsi pendapatan', align: 'right', cell: r => (
      <span className="flex items-center justify-end gap-3">
        <span aria-hidden className="grant-track h-1.5 w-20 overflow-hidden rounded-sm">
          <span className="block h-full bg-brand-strong" style={{ width: (total > 0 ? r.revenue / total * 100 : 0) + '%' }} />
        </span>
        <span className="min-w-14 tabular-nums">{revenueShare(r, total)}</span>
      </span>
    ) },
    { id: 'bundle', header: 'Terjual', align: 'right', cell: r => count(r.bundles) + ' bundle' },
    { id: 'pendapatan', header: 'Pendapatan', align: 'right', cell: r => (
      <span className="flex items-center justify-end gap-2 font-semibold">
        {money(r.revenue)}<ChevronRight size={16} className="shrink-0 text-brand-strong" aria-hidden />
      </span>
    ) },
  ]
}

interface Props {
  dateFrom: string
  dateTo: string
  today: string
  outletId: string
  scope: string
}

export function BundleReportTab(props: Props) {
  const { dateFrom, dateTo, outletId } = props
  const invalid = dateRangeError(dateFrom, dateTo)
  const rq = usePolledQuery(
    () => invalid ? Promise.resolve(undefined) : api.getBundleReport(bundleReportParams(dateFrom, dateTo, outletId)),
    [dateFrom, dateTo, outletId],
  )
  return <BundleReportView {...props} report={rq.data} loading={rq.loading} error={rq.error} onRetry={rq.refetch} />
}

// Keep a selected filter available even when the new period has no matching sales.
function options(rows: Row[], label: (r: Row) => string, selected: string) {
  const values = new Set(rows.map(label))
  if (selected) values.add(selected)
  return [...values].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
    .map(v => <option key={v} value={v}>{v}</option>)
}

interface ViewProps extends Omit<Props, 'outletId'> {
  report: BundleReport | undefined
  loading: boolean
  error: string | null
  onRetry: () => void
}

export function BundleReportView({ dateFrom, dateTo, today, scope, report, loading, error, onRetry }: ViewProps) {
  const [state, setState] = useListState(SCHEMA)
  const { aroma, lini, ukuran } = state
  const rangeError = dateRangeError(dateFrom, dateTo)
  const all = report?.data ?? []
  const rows = filterBundles(all, state)
  const filters = [aroma.trim(), lini, ukuran].filter(Boolean)
  const totals = sumBundleRows(rows)
  const page = pageOf(state.hal)
  const [selected, setSelected] = useState<string | null>(null)
  const shown = rows.slice((page - 1) * LIMIT, page * LIMIT)
  const detail = shown.find(r => rowKey(r) === selected)
  if (selected && !detail) setSelected(null)

  useEffect(() => {
    const target = pageToClamp(page, rows.length, LIMIT)
    if (report && !error && target !== null) setState({ hal: target }, { replace: true })
  }, [report, error, page, rows.length, setState])

  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter bundle" value={{ dateFrom, dateTo, aroma, lini, ukuran }}
        reset={{ dateFrom: today, dateTo: today, aroma: '', lini: '', ukuran: '' }}
        summary={filters}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          aroma: v.aroma, lini: v.lini, ukuran: v.ukuran, hal: 1,
        }, { replace: v.aroma !== aroma || v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <ListSearch showLabel label="Cari aroma" placeholder="Nama aroma"
            value={v.aroma} onChange={aroma => set({ ...v, aroma })} />
          <Select label="Lini" value={v.lini} onChange={e => set({ ...v, lini: e.target.value })}>
            <option value="">Semua lini</option>{options(all, bundleLineText, v.lini)}
          </Select>
          <Select label="Ukuran" value={v.ukuran} onChange={e => set({ ...v, ukuran: e.target.value })}>
            <option value="">Semua ukuran</option>{options(all, sizeText, v.ukuran)}
          </Select>
        </>}
        extra={() => <p className="text-[13px] text-ink-700 max-lg:mt-4">{scope} · Berdasarkan hari bisnis penjualan</p>}
      />
      {rangeError ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{rangeError}</p> : <>
        <StatTiles label="Ringkasan penjualan bundle" className="report-summary" columns="grid-cols-3" tiles={[
          { label: 'Total pendapatan', value: report ? money(totals.revenue) : '—' },
          { label: 'Bundle terjual', value: report ? count(totals.bundles) : '—' },
          { label: 'Total diskon', value: report ? money(totals.discount) : '—' },
        ]} />
        <div className="trx-table">
          <DataTable title="Penjualan bundle" titleCount={report ? rows.length : undefined} caption="Penjualan bundle"
            columns={columns(totals.revenue)} rows={shown} rowKey={rowKey} rowHeight={62}
            selectedKey={selected} onRowClick={r => setSelected(rowKey(r))}
            loading={loading && !report} onRetry={onRetry}
            error={error ? `Gagal memuat laporan bundle. ${report ? 'Data sebelumnya masih ditampilkan. ' : ''}${error}` : null}
            empty={<EmptyState icon={<Package />} title={filters.length ? 'Tidak ada bundle yang sesuai dengan filter' : 'Belum ada bundle terjual pada rentang ini'} />}
            titleActions={<ExportButton rowCount={report ? rows.length : null} disabled={loading || !!error}
              filterSummary={[scope, dateFrom, dateTo, ...filters].filter(Boolean)}
              onExport={() => exportToCSV(rows.map(bundleCsvRow), buildExportName('laporan-bundle', [scope, dateFrom, dateTo, ...filters]))} />}
            footer={rows.length > LIMIT
              ? <ReportPager page={page} total={rows.length} limit={LIMIT} onChange={hal => setState({ hal })} />
              : undefined}
          />
        </div>
        {detail && <BundleDetail row={detail} total={totals.revenue} onClose={() => setSelected(null)} />}
      </>}
    </div>
  )
}

function BundleDetail({ row, total, onClose }: { row: Row; total: number; onClose: () => void }) {
  const average = (value: number) => row.bundles ? money(Math.round(value / row.bundles)) : '—'
  return (
    <SlideOver open docked title="Detail bundle" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        <section>
          <h3 className="text-lg font-semibold">{row.productName}</h3>
          <p className="mt-1 text-ink-500">{variant(row)}</p>
          <dl className="mt-5 grid grid-cols-2 gap-4">
            <div><dt>Bundle terjual</dt><dd>{count(row.bundles)}</dd></div>
            <div><dt>Porsi pendapatan</dt><dd>{revenueShare(row, total)}</dd></div>
            <div><dt>Pendapatan</dt><dd>{money(row.revenue)}</dd></div>
            <div><dt>Diskon</dt><dd>{money(row.discount)}</dd></div>
          </dl>
        </section>
        <section className="space-y-4 border-t border-paper-2 pt-5">
          <h3 className="text-base font-semibold">Rata-rata per bundle</h3>
          <dl className="shift-figures space-y-3">
            <div><dt>Pendapatan</dt><dd>{average(row.revenue)}</dd></div>
            <div><dt>Diskon</dt><dd>{average(row.discount)}</dd></div>
          </dl>
        </section>
        <section className="space-y-2 border-t border-paper-2 pt-5">
          <h3 className="font-semibold">Cara membaca laporan</h3>
          <p className="leading-relaxed text-ink-700">Aroma, lini, dan ukuran mengikuti botol besar. Pendapatan dan diskon mencakup semua isi paket. Bundle yang diretur tidak dihitung.</p>
          <p className="leading-relaxed text-ink-700">Porsi pendapatan menunjukkan kontribusi varian ini terhadap total pendapatan bundle sesuai filter.</p>
        </section>
      </div>
    </SlideOver>
  )
}
