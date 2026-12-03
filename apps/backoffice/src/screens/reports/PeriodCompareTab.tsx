import { useState } from 'react'
import type { PeriodCompareReport } from '@mandalika/api'
import { GitCompareArrows } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Input, Select } from '../../ui/Field'
import {
  COMPARE_B_LABEL, COMPARE_B_ORDER, compareFilterSummary, kpis, outletRows, periodDays, periodNotes, productRows,
  toCompareOutletExport, toCompareProductExport,
  type CompareChange, type CompareKpi, type CompareModeB, type CompareOutletRow, type CompareProductRow, type CompareSort, type DayRange,
} from './periodCompare'

const OUTLET_EXPORT = 'bandingkan-periode-outlet'
const PRODUCT_EXPORT = 'bandingkan-periode-produk'
const PRODUCT_LIMIT = 50

const SORT_LABEL: Record<CompareSort, string> = {
  'penjualan-a': 'Penjualan A',
  naik: 'Naik terbesar',
  turun: 'Turun terbesar',
}
const SORT_ORDER: CompareSort[] = ['penjualan-a', 'naik', 'turun']

const fullRupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const integer = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1, signDisplay: 'exceptZero', style: 'percent' })
const dayFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

type Fmt = (n: number) => string
const money: Fmt = (n) => fullRupiah.format(n)
const count: Fmt = (n) => integer.format(n)
const signed = (fmt: Fmt): Fmt => (n) => `${n > 0 ? '+' : ''}${fmt(n)}`

const formatDay = (d: string) => dayFormat.format(new Date(`${d}T00:00:00Z`))
const periodLine = (label: string, r: DayRange) => {
  const range = r.from === r.to ? formatDay(r.from) : `${formatDay(r.from)} - ${formatDay(r.to)}`
  return `${label}: ${range} (${periodDays(r)} hari)`
}

const tone = (diff: number) => (diff > 0 ? 'text-success' : diff < 0 ? 'text-danger' : 'text-ink-700')

/** Selisih and %: green up, red down; "baru" when B was 0; blank when there is nothing to compare. */
function ChangeText({ change, fmt }: { change: CompareChange | null; fmt: Fmt }) {
  if (change === null || (change.diff === 0 && change.pct === null && !change.isNew)) return <span className="text-ink-500">-</span>
  const pct = change.isNew ? 'baru' : change.pct === null ? '' : percent.format(change.pct)
  return (
    <span className={`whitespace-nowrap font-bold ${tone(change.diff)}`}>
      {signed(fmt)(change.diff)}{pct && ` (${pct})`}
    </span>
  )
}

const KPI_FMT: Record<CompareKpi['key'], Fmt> = { netSales: money, transactions: count, avgBasket: money, itemsSold: count }

function KpiTile({ kpi }: { kpi: CompareKpi }) {
  const fmt = KPI_FMT[kpi.key]
  const show = (v: number | null) => (v === null ? '-' : fmt(v))
  return (
    <Card className="space-y-1 p-4" data-testid={`compare-kpi-${kpi.key}`}>
      <p className="text-xs font-bold text-ink-700">{kpi.label}</p>
      <p className="text-sm text-ink-700">A <span className="text-lg font-black text-ink-900">{show(kpi.a)}</span></p>
      <p className="text-sm text-ink-700">B <span className="text-base font-bold text-ink-900">{show(kpi.b)}</span></p>
      <p className="text-sm text-ink-700">Selisih <ChangeText change={kpi.change} fmt={fmt} /></p>
    </Card>
  )
}

const OUTLET_COLUMNS: Column<CompareOutletRow>[] = [
  { id: 'outlet', header: 'Outlet', cell: (r) => <span className="font-bold">{r.outletName}</span> },
  { id: 'netA', header: 'Penjualan A', align: 'right', cell: (r) => money(r.netSalesA) },
  { id: 'netB', header: 'Penjualan B', align: 'right', cell: (r) => money(r.netSalesB) },
  { id: 'diff', header: 'Selisih', align: 'right', cell: (r) => <ChangeText change={r} fmt={money} /> },
  { id: 'trxA', header: 'Transaksi A', align: 'right', cell: (r) => count(r.transactionsA) },
  { id: 'trxB', header: 'Transaksi B', align: 'right', cell: (r) => count(r.transactionsB) },
  { id: 'basketA', header: 'Keranjang A', align: 'right', cell: (r) => (r.basketA === null ? '-' : money(r.basketA)) },
  { id: 'basketB', header: 'Keranjang B', align: 'right', cell: (r) => (r.basketB === null ? '-' : money(r.basketB)) },
]

const PRODUCT_COLUMNS: Column<CompareProductRow>[] = [
  { id: 'product', header: 'Produk', cell: (r) => <span className="font-bold">{r.productName}</span> },
  { id: 'qtyA', header: 'Qty A', align: 'right', cell: (r) => count(r.quantityA) },
  { id: 'qtyB', header: 'Qty B', align: 'right', cell: (r) => count(r.quantityB) },
  { id: 'revA', header: 'Penjualan A', align: 'right', cell: (r) => money(r.revenueA) },
  { id: 'revB', header: 'Penjualan B', align: 'right', cell: (r) => money(r.revenueB) },
  { id: 'diff', header: 'Selisih', align: 'right', cell: (r) => <ChangeText change={r} fmt={money} /> },
]

function ExportPair({ rows, name, filterSummary }: { rows: Record<string, unknown>[]; name: string; filterSummary: string[] }) {
  const props = { rowCount: rows.length, filterSummary, disabled: rows.length === 0 }
  return (
    <div className="flex items-center gap-2">
      <ExportButton formats={['csv']} {...props} onExport={() => exportToCSV(rows, name)} />
      <ExportButton formats={['xlsx']} {...props} onExport={() => exportToXLSX(rows, name)} />
    </div>
  )
}

interface ProductCardProps {
  report: PeriodCompareReport
  filterSummary: string[]
}

/** "Per produk": search and sort apply to the table and to the export; only the table honours the 50-row limit. */
function ProductCard({ report, filterSummary }: ProductCardProps) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<CompareSort>('penjualan-a')
  const [showAll, setShowAll] = useState(false)
  const rows = productRows(report, search, sort)
  const shown = showAll ? rows : rows.slice(0, PRODUCT_LIMIT)
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <h3 className="mr-auto text-base font-black text-ink-900">Per produk</h3>
        <Input type="search" label="Cari produk" placeholder="Cari produk" value={search} onChange={(e) => setSearch(e.target.value)} className="w-auto" />
        <Select label="Urutkan" value={sort} onChange={(e) => setSort(e.target.value as CompareSort)} className="w-auto">
          {SORT_ORDER.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
        </Select>
        <ExportPair rows={toCompareProductExport(rows)} name={PRODUCT_EXPORT} filterSummary={filterSummary} />
      </div>
      <DataTable caption="Per produk" columns={PRODUCT_COLUMNS} rows={shown} rowKey={(r) => r.productId} empty="Tidak ada produk yang cocok" />
      {!showAll && rows.length > PRODUCT_LIMIT && (
        <Button variant="secondary" size="sm" onClick={() => setShowAll(true)}>Tampilkan semua ({rows.length})</Button>
      )}
      <p className="text-xs text-ink-700">Penjualan produk = nilai baris, sebelum diskon transaksi.</p>
    </Card>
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
  filterSummary: string[]
  onRetry: () => void
}

/** Tiles, per-outlet table and per-product card (presentational). */
export function PeriodCompareView({ report, loading, error, a, b, showOutlets, filterSummary, onRetry }: ViewProps) {
  if (error && !report) {
    return (
      <p role="alert" className="text-sm font-bold text-danger">
        Gagal memuat data. {error} <button type="button" className="underline" onClick={onRetry}>Coba lagi</button>
      </p>
    )
  }
  if (loading && !report) return <p className="text-sm text-ink-700">Memuat…</p>
  if (!report || isEmptyReport(report)) return <EmptyState icon={<GitCompareArrows />} title="Belum ada penjualan pada kedua periode ini" />
  const outlets = outletRows(report)
  return (
    <>
      {error && <p role="alert" className="text-sm font-bold text-danger">Gagal memuat data. Data sebelumnya ditampilkan. {error}</p>}
      <div className="space-y-1 text-sm text-ink-700">
        <p className="font-bold text-ink-900">{periodLine('Periode A', a)} · {periodLine('Periode B', b)}</p>
        {periodNotes(a, b).map((n) => <p key={n}>{n}</p>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis(report).map((k) => <KpiTile key={k.key} kpi={k} />)}
      </div>
      <p className="text-xs text-ink-700">Refund dikurangkan pada hari refund, sama seperti Ringkasan.</p>
      {showOutlets && (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="mr-auto text-base font-black text-ink-900">Per outlet</h3>
            <ExportPair rows={toCompareOutletExport(outlets)} name={OUTLET_EXPORT} filterSummary={filterSummary} />
          </div>
          <DataTable caption="Per outlet" columns={OUTLET_COLUMNS} rows={outlets} rowKey={(r) => r.outletId} />
        </Card>
      )}
      <ProductCard report={report} filterSummary={filterSummary} />
    </>
  )
}

interface BControlsProps {
  /** The B range as shown (derived from A, or the typed dates). */
  range: DayRange
  mode: CompareModeB
  /** Picking a mode; 'pilih' keeps the range shown, any other mode clears the typed dates. */
  onMode: (next: CompareModeB) => void
  /** Editing a date switches to Pilih sendiri with both dates. */
  onEdit: (side: 'dari' | 'sampai', value: string) => void
}

/** The Periode B select and its Dari/Sampai inputs, for the hub's date card. */
export function PeriodBControls({ range, mode, onMode, onEdit }: BControlsProps) {
  return (
    <>
      <Select label="Periode B" value={mode} onChange={(e) => onMode(e.target.value as CompareModeB)} className="w-auto">
        {COMPARE_B_ORDER.map((m) => <option key={m} value={m}>{COMPARE_B_LABEL[m]}</option>)}
      </Select>
      <Input type="date" label="Dari B" value={range.from} max={range.to || undefined} onChange={(e) => onEdit('dari', e.target.value)} className="w-auto" />
      <Input type="date" label="Sampai B" value={range.to} min={range.from || undefined} onChange={(e) => onEdit('sampai', e.target.value)} className="w-auto" />
    </>
  )
}

interface TabProps {
  a: DayRange
  b: DayRange
  outletId: string
  /** The outlet's name for the export summary; null = all outlets. */
  outletName: string | null
}

/**
 * Laporan > Bandingkan Periode: Periode A against Periode B. Both ranges, and their validation, live in the hub's
 * date card. Cari/Urutkan/Tampilkan semua are local state and survive a range change; the polled query refetches on
 * its deps and drops the old data itself.
 */
export function PeriodCompareTab({ a, b, outletId, outletName }: TabProps) {
  // Two 366-day aggregations: poll every 5 minutes, not the 12-second default.
  const rq = usePolledQuery<PeriodCompareReport>(
    () => api.getPeriodCompare({ aFrom: a.from, aTo: a.to, bFrom: b.from, bTo: b.to, outletId: outletId || undefined }),
    [a.from, a.to, b.from, b.to, outletId],
    300000,
  )
  return (
    <div className="space-y-5">
      <PeriodCompareView
        report={rq.data}
        loading={rq.loading}
        error={rq.error}
        a={a}
        b={b}
        showOutlets={outletId === ''}
        filterSummary={compareFilterSummary(a, b, outletName)}
        onRetry={() => void rq.refetch()}
      />
    </div>
  )
}
