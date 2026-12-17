import { useState, type ReactNode } from 'react'
import type { PeriodCompareReport } from '@mandalika/api'
import { ChevronRight, GitCompareArrows } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { buildExportName, exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { SlideOver } from '../../ui/SlideOver'
import { wrapMoney } from '../../ui/wrapMoney'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Input, Select } from '../../ui/Field'
import {
  change, comparisonDates, PRODUCT_LIMIT, compareFilterSummary, kpis, outletRows, periodDays, periodNotes, productFooterText, productRows,
  toCompareOutletExport, toCompareProductExport,
  type CompareChange, type CompareKpi, type CompareOutletRow, type CompareProductRow, type CompareSort, type DayRange,
} from './periodCompare'

const OUTLET_EXPORT = 'bandingkan-periode-outlet'
const PRODUCT_EXPORT = 'bandingkan-periode-produk'

const SORT_LABEL: Record<CompareSort, string> = {
  'penjualan-a': 'Penjualan A',
  naik: 'Naik terbesar',
  turun: 'Turun terbesar',
}
const SORT_ORDER: CompareSort[] = ['penjualan-a', 'naik', 'turun']

const fullRupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const integer = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1, signDisplay: 'exceptZero', style: 'percent' })
type Fmt = (n: number) => string
const money: Fmt = (n) => wrapMoney(fullRupiah.format(n))
const count: Fmt = (n) => integer.format(n)
const signed = (fmt: Fmt): Fmt => (n) => `${n > 0 ? '+' : ''}${fmt(n)}`

const periodLine = (label: string, r: DayRange) =>
  `${label} · ${comparisonDates(r.from, r.to)} (${periodDays(r)} hari)`

function ChangeText({ change, fmt }: { change: CompareChange | null; fmt: Fmt }) {
  if (!change || (!change.diff && change.pct === null)) return <span className="text-ink-500">—</span>
  const pct = change.isNew ? 'baru' : change.pct === null ? '' : percent.format(change.pct)
  const tone = change.diff > 0 ? 'text-success' : change.diff < 0 ? 'text-danger' : 'text-ink-700'
  return (
    <span className={'inline-flex flex-wrap items-baseline gap-x-1.5 font-semibold ' + tone}>
      <span>{signed(fmt)(change.diff)}</span>
      {pct && <span className="text-[13px] font-medium">({pct})</span>}
    </span>
  )
}

const KPI_FMT: Record<CompareKpi['key'], Fmt> = { netSales: money, transactions: count, avgBasket: money, itemsSold: count }

function KpiTile({ kpi }: { kpi: CompareKpi }) {
  const fmt = KPI_FMT[kpi.key]
  const show = (v: number | null) => (v === null ? '—' : fmt(v))
  return (
    <Card data-testid={`compare-kpi-${kpi.key}`}>
      <dt className="text-ink-700">{kpi.label}</dt>
      <dd className="mt-1 text-xl tracking-tight"><span className="compare-key">A</span>{show(kpi.a)}</dd>
      <dd className="mt-1 text-sm text-ink-700"><span className="compare-key">B</span>{show(kpi.b)}</dd>
      <dd className="mt-2 text-sm"><span className="sr-only">Selisih </span><ChangeText change={kpi.change} fmt={fmt} /></dd>
    </Card>
  )
}

type Row = CompareOutletRow | CompareProductRow
type Metric = { label: string; a: number | null; b: number | null; fmt: Fmt }
const rowId = (r: Row) => 'outletId' in r ? r.outletId : r.productId
const rowName = (r: Row) => 'outletName' in r ? r.outletName : r.productName
const salesA = (r: Row) => 'netSalesA' in r ? r.netSalesA : r.revenueA
const salesB = (r: Row) => 'netSalesB' in r ? r.netSalesB : r.revenueB
const volumeA = (r: Row) => 'transactionsA' in r ? r.transactionsA : r.quantityA
const volumeB = (r: Row) => 'transactionsB' in r ? r.transactionsB : r.quantityB

function MetricPair({ label, a, b, fmt }: Metric) {
  const max = Math.max(Math.abs(a ?? 0), Math.abs(b ?? 0)) || 1
  const negative = (a ?? 0) < 0 || (b ?? 0) < 0
  return (
    <section className="space-y-3 border-t border-paper-2 pt-4">
      <h3 className="text-base font-semibold">{label}</h3>
      {([a, b]).map((v, i) => (
        <div key={i} className="flex items-center gap-3">
          <span className="text-ink-700">Periode {i ? 'B' : 'A'}</span>
          {!negative && <span className="grant-track h-2 flex-1 rounded-sm" aria-hidden>
            <span className={'block h-full rounded-sm ' + (i ? 'bg-ink-500' : 'bg-brand-strong')} style={{ width: (v ?? 0) / max * 100 + '%' }} />
          </span>}
          <span className="ml-auto min-w-28 text-right">{v === null ? '—' : fmt(v)}</span>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-2">
        <span className="text-ink-700">Selisih</span>
        <ChangeText change={a === null || b === null ? null : change(a, b)} fmt={fmt} />
      </div>
    </section>
  )
}

type Scope = { a: DayRange; b: DayRange; outletName: string | null }

function ComparisonDetails({ row, scope, onClose }: { row: Row; scope: Scope; onClose: () => void }) {
  const { a, b, outletName } = scope
  const outlet = 'outletId' in row
  return (
    <SlideOver open docked title={outlet ? 'Detail outlet' : 'Detail produk'} onClose={onClose} dirty={false}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="compare-details space-y-5 text-sm tabular-nums wrap-anywhere">
        <section>
          <h3 className="text-lg font-semibold">{rowName(row)}</h3>
          {!outlet && <p className="text-ink-700">{outletName ?? 'Semua outlet'}</p>}
          <p className="mt-3">{periodLine('A', a)}</p>
          <p>{periodLine('B', b)}</p>
        </section>
        <MetricPair label={outlet ? 'Penjualan bersih' : 'Penjualan produk'} a={salesA(row)} b={salesB(row)} fmt={money} />
        <MetricPair label={outlet ? 'Transaksi' : 'Item terjual'} a={volumeA(row)} b={volumeB(row)} fmt={count} />
        {outlet && <MetricPair label="Rata-rata keranjang" a={row.basketA} b={row.basketB} fmt={money} />}
        <MetricPair label="Rata-rata penjualan per hari" a={salesA(row) / periodDays(a)} b={salesB(row) / periodDays(b)} fmt={money} />
        <p className="text-[13px] text-ink-700">{outlet
          ? 'Refund mengurangi penjualan bersih pada hari refund.'
          : 'Penjualan produk dihitung sebelum diskon transaksi. Retur mengurangi jumlah dan nilai item pada periode penjualan asal.'}
          {' '}Rata-rata harian mencakup semua hari dalam periode, termasuk hari tanpa penjualan.</p>
      </div>
    </SlideOver>
  )
}

function columns(outlets: boolean, max: number): Column<Row>[] {
  const unit = outlets ? 'Transaksi' : 'Item'
  return [
    { id: 'name', header: outlets ? 'Outlet' : 'Produk', cell: r => <span className="font-medium">{rowName(r)}</span> },
    { id: 'a', header: 'Penjualan A', align: 'right', cell: r => <span className="font-medium">{money(salesA(r))}</span> },
    { id: 'b', header: 'Penjualan B', align: 'right', cell: r => money(salesB(r)) },
    { id: 'volumeA', header: unit + ' A', align: 'right', cell: r => count(volumeA(r)) },
    { id: 'volumeB', header: unit + ' B', align: 'right', cell: r => count(volumeB(r)) },
    { id: 'diff', header: 'Selisih penjualan', align: 'right', cell: r => (
      <span className="flex items-center justify-end gap-3 py-2">
        <span aria-hidden className="compare-axis">
          <span style={{ width: Math.abs(r.diff) / max * 50 + '%', [r.diff < 0 ? 'right' : 'left']: '50%' }} />
        </span>
        <span className="compare-delta">
          <span className="compare-pair text-[13px] text-ink-700">A · {money(salesA(r))}<br />B · {money(salesB(r))}</span>
          <ChangeText change={r} fmt={money} />
        </span>
        <ChevronRight size={16} className="shrink-0 text-brand-strong" aria-hidden />
      </span>
    ) },
  ]
}

function ComparisonTable({ rows, scope, products = false, ...props }: {
  rows: Row[]; scope: Scope; products?: boolean; titleActions: ReactNode
  titleCount: number; footer?: ReactNode; empty?: ReactNode
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const row = rows.find(r => rowId(r) === selected)
  const title = products ? 'Per produk' : 'Per outlet'
  const max = rows.reduce((m, r) => Math.max(m, Math.abs(r.diff)), 1)
  return (
    <div className="compare-table">
      <DataTable {...props} title={title} caption={title} columns={columns(!products, max)}
        rows={rows} rowKey={rowId} rowHeight={56} selectedKey={selected} onRowClick={r => setSelected(rowId(r))} />
      {row && <ComparisonDetails row={row} scope={scope} onClose={() => setSelected(null)} />}
    </div>
  )
}

/** File name base: module + outlet label + both ranges (+ the product search); the export adds today's date. */
function exportName(base: string, a: DayRange, b: DayRange, outletName: string | null, search = ''): string {
  return buildExportName(base, [outletName ?? 'Semua Outlet', `A ${a.from}..${a.to}`, `B ${b.from}..${b.to}`, search.trim()])
}

function ExportPair({ rows, name, filterSummary, stale }: { stale: boolean; rows: Record<string, unknown>[]; name: string; filterSummary: string[] }) {
  const props = { rowCount: rows.length, filterSummary, disabled: stale || rows.length === 0 }
  return (
    <div className="flex items-center gap-2">
      <ExportButton formats={['csv']} {...props} onExport={() => exportToCSV(rows, name)} />
      <ExportButton formats={['xlsx']} {...props} onExport={() => exportToXLSX(rows, name)} />
    </div>
  )
}

/** Cari / Urutkan / Tampilkan semua; owned by the tab so they survive a range or outlet change. */
export interface ProductViewState {
  search: string
  sort: CompareSort
  showAll: boolean
  setSearch: (v: string) => void
  setSort: (v: CompareSort) => void
  setShowAll: (v: boolean) => void
}

interface ProductCardProps {
  report: PeriodCompareReport
  a: DayRange
  b: DayRange
  outletName: string | null
  stale: boolean
  view: ProductViewState
}

/** "Per produk": search and sort apply to the table and to the export; only the table honours the 50-row limit. */
function ProductCard({ report, a, b, outletName, view, stale }: ProductCardProps) {
  const { search, sort, showAll, setSearch, setSort, setShowAll } = view
  const rows = productRows(report, search, sort)
  const shown = showAll ? rows : rows.slice(0, PRODUCT_LIMIT)
  const footerText = productFooterText(rows.length, shown.length, search)

  return (
    <div className="space-y-2" data-testid="compare-per-produk">
      <p className="sr-only" role="status">{footerText ?? 'Tidak ada produk yang cocok'}</p>
      <ComparisonTable products scope={{ a, b, outletName }} rows={shown} titleCount={rows.length}
        empty="Tidak ada produk yang cocok"
        titleActions={
          <div className="compare-tools flex flex-wrap items-end gap-3">
            <Input type="search" label="Cari produk" placeholder="Nama produk" value={search} onChange={(e) => setSearch(e.target.value)} className="w-auto" />
            <Select label="Urutkan" value={sort} onChange={(e) => setSort(e.target.value as CompareSort)} className="w-auto">
              {SORT_ORDER.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
            </Select>
            <ExportPair
              stale={stale} rows={toCompareProductExport(rows)}
              name={exportName(PRODUCT_EXPORT, a, b, outletName, search)}
              filterSummary={compareFilterSummary(a, b, outletName, search)}
            />
          </div>
        }
        footer={
          footerText && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-ink-700">
              <p>{footerText}</p>
              {rows.length > PRODUCT_LIMIT && (
                <Button variant="secondary" size="sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${rows.length})`}
                </Button>
              )}
            </div>
          )
        }
      />
      <p className="text-xs text-ink-700">Penjualan produk dihitung sebelum diskon transaksi. Retur mengurangi item pada periode penjualan asal.</p>
    </div>
  )
}

const isEmptyReport = (r: PeriodCompareReport) =>
  [r.a, r.b].every((p) => p.transactions === 0 && p.netSales === 0) && r.products.length === 0

interface ViewProps {
  report: PeriodCompareReport | undefined
  loading: boolean
  error: string | null
  a: DayRange
  b: DayRange
  showOutlets: boolean
  /** The active outlet's name for the export summary and file names; null = all outlets. */
  outletName: string | null
  productView: ProductViewState
  onRetry: () => void
}

/** Tiles, per-outlet table and per-product card (presentational). */
export function PeriodCompareView({ report, loading, error, a, b, showOutlets, outletName, productView, onRetry }: ViewProps) {
  if (error && (!report || isEmptyReport(report))) {
    return (
      <p role="alert" className="text-sm font-bold text-danger">
        Gagal memuat data. {error} <button type="button" className="underline" onClick={onRetry}>Coba lagi</button>
      </p>
    )
  }
  if (loading && !report) return <p role="status" className="text-sm text-ink-700">Memuat…</p>
  if (!report || isEmptyReport(report)) return <EmptyState icon={<GitCompareArrows />} title="Belum ada penjualan pada kedua periode ini" />
  const outlets = outletRows(report)
  return (
    <>
      {error && <p role="alert" className="text-sm font-bold text-danger">Gagal memuat data. Data sebelumnya ditampilkan. {error} <button className="underline" onClick={onRetry}>Coba lagi</button></p>}
      {periodNotes(a, b).map(n => <p key={n} role="status" className="rounded-md bg-warn-bg px-4 py-3 text-sm text-warn-strong">{n}</p>)}
      <dl aria-label="Perbandingan penjualan" className="report-summary grid grid-cols-2 xl:grid-cols-4 tabular-nums wrap-anywhere">
        {kpis(report).map(k => <KpiTile key={k.key} kpi={k} />)}
      </dl>
      <p className="text-[13px] text-ink-700">
        {outletName ?? 'Semua outlet'} · {periodDays(a)} hari di A dan {periodDays(b)} hari di B.
        {' '}Selisih dihitung dari A dikurangi B. Refund mengurangi penjualan bersih pada hari refund.
      </p>
      {showOutlets && (
        <ComparisonTable rows={outlets} scope={{ a, b, outletName }} titleCount={outlets.length}
          titleActions={
            <ExportPair
              stale={!!error} rows={toCompareOutletExport(outlets)}
              name={exportName(OUTLET_EXPORT, a, b, outletName)}
              filterSummary={compareFilterSummary(a, b, outletName)}
            />
          }
        />
      )}
      <ProductCard stale={!!error} report={report} a={a} b={b} outletName={outletName} view={productView} />
    </>
  )
}

interface TabProps {
  rangeError: string | null
  a: DayRange
  b: DayRange
  /** The request's outlet filter (the switcher choice); '' = none, the server then scopes the caller itself. */
  outletId: string
  /** Whether a single outlet is active (switcher choice or the caller's own outlet); Per outlet shows only when not. */
  hasActiveOutlet: boolean
  /** The active outlet's name for the export summary and file names; null = all outlets. */
  outletName: string | null
}

/**
 * Laporan > Bandingkan Periode: Periode A against Periode B. Both ranges, and their validation, live in the hub's
 * date filters. Cari/Urutkan/Tampilkan semua live here, above the polled query, so they survive a range or outlet
 * change even though the query refetches on its deps and drops the old data (the card remounts under "Memuat…").
 */
export function PeriodCompareTab({ a, b, rangeError, outletId, hasActiveOutlet, outletName }: TabProps) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<CompareSort>('penjualan-a')
  const [showAll, setShowAll] = useState(false)
  // Two 366-day aggregations: poll every 5 minutes, not the 12-second default.
  const rq = usePolledQuery(
    () => rangeError ? Promise.resolve(undefined) : api.getPeriodCompare({ aFrom: a.from, aTo: a.to, bFrom: b.from, bTo: b.to, outletId: outletId || undefined }),
    [a.from, a.to, b.from, b.to, outletId, rangeError],
    300000,
  )
  if (rangeError) return <p role="alert" data-testid="range-error" className="text-sm text-danger">{rangeError}</p>
  return (
    <div className="space-y-4">
      <PeriodCompareView
        key={JSON.stringify([a, b, outletId, hasActiveOutlet])}
        report={rq.data}
        loading={rq.loading}
        error={rq.error}
        a={a}
        b={b}
        showOutlets={!hasActiveOutlet}
        outletName={outletName}
        productView={{ search, sort, showAll, setSearch, setSort, setShowAll }}
        onRetry={() => void rq.refetch()}
      />
    </div>
  )
}
