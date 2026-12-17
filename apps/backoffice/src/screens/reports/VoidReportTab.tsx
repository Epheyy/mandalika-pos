import { useEffect, useState } from 'react'
import { fetchAllPages, type AppSettings, type VoidReport, type VoidReportRow } from '@mandalika/api'
import { Ban, ChevronDown, ChevronRight } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { VOID_REASONS, voidReasonLabel } from '../../lib/labels/void'
import { useListState, type ListSchema } from '../../lib/router/useListState'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Select } from '../../ui/Field'
import { Pagination } from '../../ui/Pagination'
import { StatTiles } from '../../ui/StatTiles'
import { wrapMoney } from '../../ui/wrapMoney'
import { ReportDateFilters } from './ReportDateFilters'
import { reportRangeLabel } from './chooserGroups'
import { PAGING_SCHEMA, dateRangeError, dayToQuery, enumOf, isAnswerFor, pageOf, pageSizeOf, pageToClamp, totalPagesOf, uuidOf } from './reportFilters'
import { VoidDetailPanel, VoidStatus } from './VoidDetailPanel'
import { formatVoidTime, reasonCards, replacementVoided, voidCsvRecords } from './voidReport'

const VOID_SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  alasan: { key: 'alasan', default: '' },
  oleh: { key: 'oleh', default: '' },
  tutup: { key: 'tutup', default: '' },
  hal: PAGING_SCHEMA.hal,
  per: PAGING_SCHEMA.per,
} satisfies ListSchema<Record<string, string | number>>

const REASON_CODES = VOID_REASONS.map(r => r.code)
const money = (n: number) => BRAND.currency.format(n)
const COLUMNS: Column<VoidReportRow>[] = [
  {
    id: 'asli', header: 'No. struk asli',
    cell: r => (
      <span className="block py-2">
        <span className="block font-semibold text-brand-strong">{r.orderNumber}</span>
        <span className="block text-xs text-ink-500 mt-1">{reportRangeLabel(r.businessDate, r.businessDate)}</span>
        <span className="trx-compact text-xs mt-1">{r.outletName}</span>
        {r.afterClose && <span className="trx-compact text-xs text-warn-strong mt-1">Setelah shift ditutup</span>}
      </span>
    ),
  },
  {
    id: 'outlet', header: 'Outlet',
    cell: r => <>{r.outletName}<span className="block text-xs text-ink-500 mt-1">{r.soldByName}</span></>,
  },
  {
    id: 'oleh', header: 'Dibatalkan oleh',
    cell: r => <>{r.voidedByName || '—'}{r.voidedAt && <span className="block text-xs text-ink-500 mt-1">{formatVoidTime(r.voidedAt)}</span>}</>,
  },
  {
    id: 'alasan', header: 'Alasan',
    cell: r => <>{r.reasonCode ? voidReasonLabel(r.reasonCode) : '—'}
      {r.afterClose && <span className="block text-xs text-warn-strong mt-1">Setelah shift ditutup</span>}</>,
  },
  {
    id: 'pengganti', header: 'Pengganti',
    cell: r => r.replacementOrderNumber ? (
      <>
        {r.replacementOrderNumber}
        {r.replacementTotal != null && (
          <span className="block text-xs text-ink-500 mt-1">
            {replacementVoided(r) ? <s>{money(r.replacementTotal)}</s> : money(r.replacementTotal)}
          </span>
        )}
      </>
    ) : '—',
  },
  { id: 'status', header: 'Status', cell: r => <VoidStatus row={r} /> },
  {
    id: 'total', header: 'Total asli', align: 'right',
    cell: r => (
      <div className="flex items-center justify-end gap-2">
        <span className="font-semibold">{money(r.originalTotal)}</span>
        <ChevronRight className="size-4 shrink-0 text-brand" aria-hidden="true" />
      </div>
    ),
  },
]

interface Props {
  dateFrom: string
  dateTo: string
  outletId: string
  today: string
  methods?: AppSettings['paymentMethods']
}

export function VoidReportTab({ dateFrom, dateTo, today, outletId, methods }: Props) {
  const { user } = useAuth()
  const [state, setState] = useListState(VOID_SCHEMA)
  const reason = enumOf<string>(state.alasan, REASON_CODES, '')
  const afterClose = state.tutup === '1'
  const error = dateRangeError(dateFrom, dateTo)
  // Only Admin can load the user directory. Ignore hand-typed voider filters for all other roles.
  const isAdmin = user?.role === 'admin'
  const voider = isAdmin ? uuidOf(state.oleh) : ''
  const users = usePolledQuery(async () => isAdmin ? (await api.listUsers(1, 200)).data : [], [isAdmin], 300000)
  const selectedName = users.data?.find(u => u.id === voider)?.displayName
  const filterLabels = [reason && voidReasonLabel(reason), voider && (selectedName || 'Pengguna terpilih'), afterClose ? 'Setelah shift ditutup' : ''].filter(Boolean)

  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter pembatalan"
        value={{ dateFrom, dateTo, reason, voider, afterClose }}
        reset={{ dateFrom: today, dateTo: today, reason: '', voider: '', afterClose: false }}
        summary={filterLabels}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          alasan: v.reason, oleh: isAdmin ? v.voider : '', tutup: v.afterClose ? '1' : '', hal: 1,
        }, { replace: v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <Select label="Alasan" value={v.reason} onChange={e => set({ ...v, reason: e.target.value })}>
            <option value="">Semua alasan</option>
            {VOID_REASONS.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
          </Select>
          {isAdmin && <Select label="Dibatalkan oleh" value={v.voider} onChange={e => set({ ...v, voider: e.target.value })}>
            <option value="">Semua</option>
            {v.voider && !users.data?.some(u => u.id === v.voider) && <option value={v.voider}>Pengguna terpilih</option>}
            {users.data?.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}
          </Select>}
        </>}
        extra={(v, set) => (
          <label className="flex items-center gap-2 min-h-11 text-sm cursor-pointer max-lg:mt-3">
            <input type="checkbox" className="size-4 accent-brand" checked={v.afterClose}
              onChange={e => set({ ...v, afterClose: e.target.checked })} />
            Setelah shift ditutup
          </label>
        )}
      />
      {isAdmin && users.error && <p role="alert" className="text-sm text-danger">Daftar pengguna gagal dimuat.</p>}
      {error ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{error}</p> : (
        <VoidResults key={JSON.stringify([dateFrom, dateTo, outletId, reason, voider, afterClose])}
          filters={{ dateFrom, dateTo, outletId: outletId || undefined, reasonCode: reason || undefined,
            cashierId: voider || undefined, afterClose: afterClose || undefined }}
          filterLabels={filterLabels} methods={methods} />
      )}
    </div>
  )
}

interface ResultsProps {
  filters: NonNullable<Parameters<typeof api.getVoidReport>[0]>
  filterLabels: string[]
  methods?: AppSettings['paymentMethods']
}

function VoidResults({ filters, filterLabels, methods }: ResultsProps) {
  const [state, setState] = useListState(VOID_SCHEMA)
  const page = pageOf(state.hal)
  const pageSize = pageSizeOf(state.per)
  const [selected, setSelected] = useState<string | null>(null)
  const { dateFrom, dateTo, reasonCode } = filters
  const rq = usePolledQuery<VoidReport>(
    () => api.getVoidReport({ ...filters, page, limit: pageSize }),
    [dateFrom, dateTo, filters.outletId, reasonCode, filters.cashierId, filters.afterClose, page, pageSize],
  )
  const rows = rq.data?.data ?? []
  const detail = rows.find(r => r.orderId === selected)
  if (selected && !detail) setSelected(null)
  const totals = rq.data?.totals
  const total = rq.data?.meta?.total ?? 0
  const cards = reasonCards(rq.data?.byReason)

  useEffect(() => {
    if (rq.loading || rq.error || !rq.data || !isAnswerFor(rq.data.meta, page, pageSize)) return
    const target = pageToClamp(page, total, pageSize)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [rq.loading, rq.error, rq.data, page, total, pageSize, setState])

  const runExport = async () => {
    const all = await fetchAllPages(async (p, limit) => {
      const r = await api.getVoidReport({ ...filters, page: p, limit })
      return { ...r, data: r.data.map(x => ({ ...x, id: x.orderId })) }
    })
    exportToCSV(voidCsvRecords(all), buildExportName('laporan-pembatalan', [dateFrom || '', dateTo || '', reasonCode || '']))
  }

  return (
    <>
      <StatTiles
        label="Ringkasan pembatalan" className="report-summary" columns="grid-cols-2 md:grid-cols-4"
        tiles={[
          { label: 'Pembatalan', value: totals ? totals.voids.toLocaleString('id-ID') : '—' },
          { label: 'Total asli', value: totals ? wrapMoney(money(totals.originalTotal)) : '—' },
          { label: 'Pengganti berlaku', value: totals ? wrapMoney(money(totals.replacementTotal)) : '—' },
          { label: 'Penyesuaian koreksi', value: totals ? wrapMoney(money(totals.correctionTotal)) : '—', negative: (totals?.correctionTotal ?? 0) < 0 },
        ]}
      />
      {cards.length > 0 && (
        <details className="group border border-paper-2 rounded-md">
          <summary className="flex min-h-12 cursor-pointer items-center gap-2 px-4">
            <h2 id="void-per-reason" className="text-sm font-semibold">Per alasan</h2>
            <span className="text-sm text-ink-500">({cards.length})</span>
            <ChevronDown aria-hidden="true" className="ml-auto size-4 group-open:rotate-180" />
          </summary>
          <dl aria-labelledby="void-per-reason" className="text-sm tabular-nums">
            {cards.map(c => (
              <div key={c.code} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 border-t border-paper-2 px-4 py-3">
                <dt>{c.label}</dt>
                <dd className="text-ink-700">{c.voids}<span className="max-sm:sr-only"> pembatalan</span></dd>
                <dd className="text-right font-semibold sm:min-w-36"><span className="sr-only">Total asli </span>{money(c.originalTotal)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {totals && total > totals.voids && (
        <p className="text-[13px] text-ink-700">{total - totals.voids} transaksi impor lama ditampilkan di daftar dan CSV, tetapi tidak masuk ringkasan.</p>
      )}
      <div className="trx-table">
        <DataTable
          title="Daftar pembatalan"
          caption="Daftar pembatalan"
          rowHeight={66}
          titleDescription="Menurut hari bisnis penjualan asli"
          selectedKey={selected}
          onRowClick={r => setSelected(r.orderId)}
          titleActions={
            <ExportButton qualifier="pembatalan" rowCount={rq.data ? total : null}
              filterSummary={[dateFrom && `dari ${dateFrom}`, dateTo && `sampai ${dateTo}`, ...filterLabels].filter(Boolean) as string[]}
              disabled={rq.loading || !!rq.error} onExport={runExport} />
          }
          columns={COLUMNS}
          rows={rows}
          rowKey={r => r.orderId}
          loading={rq.loading && !rq.data}
          error={rq.error ? `Gagal memuat data. Data sebelumnya mungkin ditampilkan. ${rq.error}` : null}
          onRetry={() => void rq.refetch()}
          empty={<EmptyState icon={<Ban />} title={filterLabels.length ? 'Tidak ada pembatalan yang sesuai dengan filter' : 'Belum ada pembatalan pada rentang ini'} />}
          footer={total > 0 ? (
            <Pagination page={page} totalPages={totalPagesOf(total, pageSize)} total={total} onChange={p => setState({ hal: p })}
              pageSize={pageSize} onPageSizeChange={n => setState({ per: n, hal: 1 })} />
          ) : undefined}
        />
      </div>
      {detail && <VoidDetailPanel row={detail} methods={methods} onClose={() => setSelected(null)} />}
    </>
  )
}
