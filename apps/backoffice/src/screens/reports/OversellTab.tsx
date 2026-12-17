import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react'
import type { OversellBreakdown, OversellRecord, OversellReport, OversellReportParams } from '@mandalika/api'
import { api } from '../../api'
import { usePolledQuery, type PolledQuery } from '../../hooks/usePolledQuery'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { useOpenRow } from '../../lib/openRow'
import { useListState } from '../../lib/router/useListState'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Select } from '../../ui/Field'
import { StatTiles } from '../../ui/StatTiles'
import { StatusBadge } from '../../ui/StatusBadge'
import { useToast } from '../../ui/Toast'
import { OversellDetail } from './OversellDetail'
import { ReportDateFilters } from './ReportDateFilters'
import { ReportPager } from './ReportPager'
import { PAGE_ONLY_SCHEMA, dateRangeError, dayToQuery, enumOf, isAnswerFor, pageOf, pageToClamp, uuidOf } from './reportFilters'
import { whenShort } from './shiftReport'
import {
  KIND_FILTERS, OVERSELL_CHANGED, STATUS_FILTERS, collectOversellForExport, kindLabel,
  lineLabel, oversellCsvRows, syncLagLabel,
} from './oversellLabels'

const LIMIT = 50
const MAX_CHECK = 200
const OVERSELL_SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  status: { key: 'status', default: 'open' },
  jenis: { key: 'jenis', default: '' },
  produk: { key: 'produk', default: '' },
  kasir: { key: 'kasir', default: '' },
  rentang: { key: 'rentang', default: false },
  hal: PAGE_ONLY_SCHEMA.hal,
}
const kinds = ['', 'shortage', 'unresolved_variant', 'refund_unresolved_variant'] as const
const count = (n?: number) => n?.toLocaleString('id-ID') ?? '—'

/** Remembers every option seen so a narrowed filter does not shrink its own list. */
function useRememberedOptions(rows: ReadonlyArray<OversellBreakdown> | undefined) {
  const [seen, setSeen] = useState<Record<string, string>>({})
  if (rows?.length) {
    const names = Object.fromEntries(rows.map(r => [r.key, r.name]))
    if (Object.keys(names).some(key => names[key] !== seen[key])) setSeen({ ...seen, ...names })
  }
  return useMemo(
    () => Object.entries(seen).sort((a, b) => a[1].localeCompare(b[1])).map(([key, name]) => ({ key, name })),
    [seen],
  )
}

// A selected product or cashier can disappear from the server's top 50.
function choices(options: { key: string; name: string }[], current: string, fallback: string) {
  return current && !options.some(o => o.key === current) ? [{ key: current, name: fallback }, ...options] : options
}

interface Props {
  dateFrom: string
  dateTo: string
  today: string
  scope: string
  canAcknowledge: boolean
}

/** All unchecked lines across dates match the badge. The outlet is scoped by the request header. */
export function OversellTab({ dateFrom, dateTo, today, scope, canAcknowledge }: Props) {
  const [state, setState] = useListState(OVERSELL_SCHEMA)
  const status = state.status === 'semua' ? '' : state.status === 'acknowledged' ? 'acknowledged' : 'open'
  const kind = enumOf(state.jenis, kinds, '')
  const productId = uuidOf(state.produk)
  const cashierId = uuidOf(state.kasir)
  const rangeActive = state.rentang
  const page = pageOf(state.hal)
  const invalid = rangeActive && dateRangeError(dateFrom, dateTo)
  const filters: OversellReportParams = {
    ...(rangeActive ? { dateFrom, dateTo } : {}),
    status: status || undefined, kind: kind || undefined,
    productId: productId || undefined, cashierId: cashierId || undefined,
  }
  const rq = usePolledQuery(
    () => invalid ? Promise.resolve(undefined) : api.listOversellReport({ ...filters, page, limit: LIMIT }),
    [status, kind, productId, cashierId, rangeActive, dateFrom, dateTo, page],
  )
  const { summary, meta } = rq.data ?? {}
  const products = choices(useRememberedOptions(summary?.byProduct), productId, 'Produk terpilih')
  const cashiers = choices(useRememberedOptions(summary?.byCashier), cashierId, 'Kasir terpilih')
  const applied = [
    STATUS_FILTERS.find(o => o.id === status)?.label ?? '',
    kind && kindLabel(kind),
    products.find(o => o.key === productId)?.name ?? '',
    cashiers.find(o => o.key === cashierId)?.name ?? '',
  ].filter(Boolean)

  useEffect(() => {
    if (rq.loading || rq.error || !meta || !isAnswerFor(meta, page)) return
    const target = pageToClamp(page, meta.total, meta.limit || LIMIT)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [rq.loading, rq.error, meta, page, setState])

  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter stok minus"
        value={{ dateFrom, dateTo, rangeActive, status, kind, productId, cashierId }}
        reset={{ dateFrom: today, dateTo: today, rangeActive: false, status: 'open', kind: '', productId: '', cashierId: '' }}
        summary={applied}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          status: v.status || 'semua', jenis: v.kind, produk: v.productId, kasir: v.cashierId, rentang: v.rangeActive, hal: 1,
        }, { replace: v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <Select label="Status" value={v.status} onChange={e => set({ ...v, status: e.target.value })}>
            {STATUS_FILTERS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
          <Select label="Jenis" value={v.kind} onChange={e => set({ ...v, kind: enumOf(e.target.value, kinds, '') })}>
            {KIND_FILTERS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
          <Select label="Produk" value={v.productId} onChange={e => set({ ...v, productId: e.target.value })}>
            <option value="">Semua produk</option>
            {products.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
          </Select>
          <Select label="Kasir" value={v.cashierId} onChange={e => set({ ...v, cashierId: e.target.value })}>
            <option value="">Semua kasir</option>
            {cashiers.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
          </Select>
        </>}
        extra={v => <p className="text-[13px] text-ink-700 max-lg:mt-4">
          {scope} · {v.rangeActive ? 'Berdasarkan hari bisnis penjualan' : 'Semua tanggal'} · Angka di menu mencakup semua tanggal.
        </p>}
      />
      {invalid ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{invalid}</p> : (
        <Results key={JSON.stringify(filters)} query={rq} filters={filters} canAcknowledge={canAcknowledge}
          exportLabels={[scope, ...(rangeActive ? [dateFrom, dateTo] : ['Semua tanggal']), ...applied]} />
      )}
    </div>
  )
}

interface ResultProps {
  query: PolledQuery<OversellReport | undefined>
  filters: OversellReportParams
  canAcknowledge: boolean
  exportLabels: string[]
}

// Selections persist across pages of one query. A new filter or outlet remounts the list.
function Results({ query: rq, filters, canAcknowledge, exportLabels }: ResultProps) {
  const [, setState] = useListState(OVERSELL_SCHEMA)
  const [selected, setSelected] = useState(new Map<string, OversellRecord>())
  const [bulk, setBulk] = useState(false)
  const [showGroups, setShowGroups] = useState(false)
  const [exportNote, setExportNote] = useState('')
  const table = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const { data: rows = [], summary, meta } = rq.data ?? {}
  const open = rows.filter(r => !r.acknowledgedAt)
  const allSelected = open.length > 0 && open.every(r => selected.has(r.id))
  // A reload can move the opened row off this page: it stays open as its last known copy (unknown, not resolved).
  const { row: current, stale: currentStale, open: openRow, close: closeRow } = useOpenRow(rows)
  const stale = rows.filter(r => r.acknowledgedAt && selected.has(r.id))
  if (stale.length) {
    const next = new Map(selected)
    for (const r of stale) next.delete(r.id)
    setSelected(next)
    setBulk(false)
  }
  const toggle = (items: OversellRecord[], checked: boolean) => {
    const next = new Map(selected)
    for (const r of items) {
      if (checked) next.set(r.id, r)
      else next.delete(r.id)
    }
    if (next.size > MAX_CHECK) {
      toast({ message: 'Pilih maksimal 200 baris untuk satu pemeriksaan.', tone: 'warn' })
      return
    }
    setSelected(next)
  }
  const close = () => { closeRow(); setBulk(false) }
  const acknowledge = async (ids: string[], note: string) => {
    const n = await api.acknowledgeOversell(ids, note || undefined)
    toast({ message: n ? count(n) + ' baris ditandai sudah dicek' : 'Baris sudah dicek sebelumnya', tone: 'ok' })
    close()
    setSelected(prev => new Map([...prev].filter(([id]) => !ids.includes(id))))
    window.dispatchEvent(new Event(OVERSELL_CHANGED))
    await rq.refetch()
    window.setTimeout(() => {
      if (!table.current || document.activeElement !== document.body) return
      const first = table.current.querySelector<HTMLElement>('tbody button')
      ;(first ?? table.current).focus()
    }, 0)
  }
  const doExport = async () => {
    setExportNote('')
    const { rows: all, truncated } = await collectOversellForExport((page, limit) => {
      if (!table.current) throw new Error('Filter atau outlet berubah. Ulangi unduhan.')
      return api.listOversellReport({ ...filters, page, limit })
    })
    if (!table.current) return
    exportToCSV(oversellCsvRows(all), buildExportName('stok-minus', exportLabels))
    if (truncated) setExportNote('CSV berisi 5.000 baris pertama. Persempit filter untuk mengunduh sisanya.')
  }
  const columns: Column<OversellRecord>[] = [
    { id: 'produk', header: 'Produk', cell: r => <span className="block py-2">
      <span className="block font-semibold text-brand-strong">{lineLabel(r)}</span>
      {r.kind !== 'shortage' && <span className="block text-xs text-warn-strong">{kindLabel(r.kind)}</span>}
      <span className="trx-compact mt-1 text-xs text-ink-500">{r.orderNumber}</span>
    </span> },
    { id: 'struk', header: 'No. struk', cell: r => <>{r.orderNumber}
      <span className="block text-xs text-ink-500">{whenShort(r.soldAt)}</span></> },
    { id: 'outlet', header: 'Outlet dan kasir', cell: r => <>{r.outletName}
      <span className="block text-xs text-ink-500">{r.cashierName}</span></> },
    { id: 'stok', header: 'Stok', align: 'right', cell: r => r.stockBefore == null ? '—' : r.stockBefore + ' → ' + r.stockAfter },
    { id: 'jeda', header: 'Jeda sinkron', align: 'right', cell: r => syncLagLabel(r.soldAt, r.recordedAt) },
    { id: 'status', header: 'Pemeriksaan', cell: r => r.acknowledgedAt ? <StatusBadge tone="ok" label="Sudah dicek" />
      : !canAcknowledge ? <StatusBadge tone="warn" label="Belum dicek" /> : (
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-warn-strong" onClick={e => e.stopPropagation()}>
          <input type="checkbox" aria-label={'Pilih ' + r.orderNumber + ' ' + lineLabel(r)}
            checked={selected.has(r.id)} onChange={e => toggle([r], e.target.checked)} />
          Belum dicek
        </label>
      ) },
    { id: 'kurang', header: 'Kurang', align: 'right', cell: r => (
      <span className="flex items-center justify-end gap-2 font-semibold">
        {r.kind === 'shortage' ? <span className="text-danger">{count(r.shortfall)} unit</span> : '—'}
        <ChevronRight size={16} aria-hidden className="shrink-0 text-brand-strong" />
      </span>
    ) },
  ]
  return <>
    <StatTiles label="Ringkasan stok minus" className={summary?.openCount ? 'report-summary has-warnings' : 'report-summary'}
      columns="grid-cols-2 md:grid-cols-4" tiles={[
        { label: 'Transaksi', value: count(summary?.orders), note: summary && count(summary.lines) + ' baris' },
        { label: 'Total kekurangan', value: count(summary?.totalShortfall), note: summary && 'Unit saat penjualan' },
        { label: 'Masih berlaku', value: count(summary?.activeShortfall), note: summary && count(summary.reversedShortfall) + ' unit direfund atau dibatalkan' },
        { label: 'Belum dicek', value: count(summary?.openCount), note: summary && 'Baris sesuai filter' },
      ]} />
    {!!summary?.lines && <>
      <div className="xl:hidden">
        <Button variant="secondary" aria-expanded={showGroups} onClick={() => setShowGroups(!showGroups)}
          icon={showGroups ? <ChevronUp size={16} /> : <ChevronDown size={16} />}>
          {showGroups ? 'Tutup rincian per produk dan kasir' : 'Lihat per produk dan kasir'}
        </Button>
      </div>
      <div className={(showGroups ? 'grid' : 'hidden') + ' items-start gap-4 md:grid-cols-2 xl:grid'}>
        <Breakdown title="Per produk" rows={summary.byProduct} total={summary.totalShortfall} />
        <Breakdown title="Per kasir" rows={summary.byCashier} total={summary.totalShortfall} />
      </div>
    </>}
    {exportNote && <p role="status" className="text-sm text-warn-strong">{exportNote}</p>}
    <p className="text-[13px] text-ink-700">
      Stok sebelum dan sesudah adalah saldo server saat penjualan diterapkan, bukan angka di layar tablet.
      Penjualan offline yang terlambat sinkron bisa tercatat kurang karena penjualan lain di antaranya;
      lihat kolom jeda sinkron sebelum menyimpulkan kesalahan kasir.
    </p>
    <div className="trx-table" ref={table} tabIndex={-1}>
      <DataTable title="Rincian stok minus" titleCount={meta?.total} caption="Baris stok minus"
        columns={columns} rows={rows} rowKey={r => r.id} rowHeight={68}
        selectedKey={current?.id ?? null} onRowClick={openRow}
        titleActions={<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {canAcknowledge && open.length > 0 && (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" aria-label="Pilih semua yang belum dicek di halaman ini" checked={allSelected}
                onChange={e => toggle(open, e.target.checked)} />
              Pilih semua di halaman ini
            </label>
          )}
          {canAcknowledge && selected.size > 0 && <>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())}>Batal pilih</Button>
            <Button size="sm" onClick={() => setBulk(true)}>Periksa ({selected.size})</Button>
          </>}
          <ExportButton rowCount={meta?.total ?? null} disabled={rq.loading || !!rq.error}
            filterSummary={exportLabels} onExport={doExport} />
        </div>}
        loading={rq.loading && !rq.data}
        error={rq.error ? 'Gagal memuat laporan stok minus. ' + (rq.data ? 'Data sebelumnya masih ditampilkan. ' : '') + rq.error : null}
        onRetry={() => void rq.refetch()}
        empty={<EmptyState icon={<AlertTriangle />} title="Tidak ada baris stok minus pada filter ini" />}
        footer={meta && meta.total > LIMIT
          ? <ReportPager page={meta.page} total={meta.total} limit={meta.limit || LIMIT} onChange={hal => setState({ hal })} />
          : undefined}
      />
    </div>
    {(current || (bulk && selected.size > 0 && canAcknowledge)) && (
      <OversellDetail rows={current ? [current] : [...selected.values()]}
        sameOrder={current ? rows.filter(r => r.orderId === current.orderId && r.id !== current.id) : []}
        stale={!!current && currentStale} onClose={close} canAcknowledge={canAcknowledge} onAcknowledge={acknowledge} />
    )}
  </>
}

function Breakdown({ title, rows, total }: { title: string; rows: OversellBreakdown[]; total: number }) {
  const [expanded, setExpanded] = useState(false)
  return <Card className="min-w-0 overflow-hidden">
    <div className="flex min-h-13 items-center justify-between gap-2 border-b border-paper-2 px-4">
      <h2 className="font-semibold">{title}</h2>
      {rows.length > 3 && <Button variant="ghost" size="sm" className="text-brand-strong! max-sm:px-1" aria-expanded={expanded}
        aria-label={(expanded ? 'Ringkas ' : 'Lihat semua ') + title.toLowerCase()} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Ringkas' : 'Lihat semua (' + rows.length + ')'}
        {expanded ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
      </Button>}
    </div>
    <ol className="divide-y divide-paper-2 px-4">
      {(expanded ? rows : rows.slice(0, 3)).map(r => <li key={JSON.stringify([r.key, r.variantSize])} className="py-3">
        <div className="flex items-baseline justify-between gap-3 text-sm wrap-anywhere">
          <span className="font-medium">{[r.name, r.variantSize].filter(Boolean).join(' · ')}</span>
          <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-3 max-sm:flex-col max-sm:items-end">
            <span className="text-xs text-ink-500">{r.lines} baris</span>
            <span className="font-semibold">{r.shortfall} unit</span>
          </span>
        </div>
        {total > 0 && <div aria-hidden className="grant-track mt-2 h-1.5 overflow-hidden rounded-sm">
          <div className="h-full bg-brand-strong" style={{ width: r.shortfall / total * 100 + '%' }} />
        </div>}
      </li>)}
    </ol>
  </Card>
}
