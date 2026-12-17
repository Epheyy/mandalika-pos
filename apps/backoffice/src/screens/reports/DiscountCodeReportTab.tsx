import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Info, Tag } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { DISCOUNT_CODE_STATUS } from '../../lib/labels/discountCode'
import { useListState } from '../../lib/router/useListState'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ListSearch, Select } from '../../ui/Field'
import { StatTiles } from '../../ui/StatTiles'
import { StatusBadge } from '../../ui/StatusBadge'
import { reportRangeLabel } from './chooserGroups'
import { CodeQuota, DiscountCodeDetail } from './DiscountCodeDetail'
import { allCodePages, averageDiscount, count, filterCodes, money, quotaOf, type CodeRow } from './discountCodeReport'
import { PAGE_ONLY_SCHEMA, dateRangeError, dayToQuery, enumOf, isAnswerFor, pageOf, pageToClamp, totalPagesOf } from './reportFilters'
import { ReportDateFilters } from './ReportDateFilters'
import { ReportPager } from './ReportPager'

const LIMIT = 50
const SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  kode: { key: 'kode', default: '' },
  status: { key: 'status', default: '' },
  hal: PAGE_ONLY_SCHEMA.hal,
}
const statuses = Object.entries(DISCOUNT_CODE_STATUS)

const CODE_COLUMNS: Column<CodeRow>[] = [
  {
    id: 'kode', header: 'Kode diskon', cell: row => (
      <span className="block py-2">
        <span className="block font-semibold text-brand-strong">{row.code || '—'}</span>
        {row.promotionName && <span className="block mt-1 text-xs text-ink-500">{row.promotionName}</span>}
        <span className="trx-compact mt-1 text-xs">{count(row.redemptions)} transaksi</span>
      </span>
    ),
  },
  { id: 'transaksi', header: 'Transaksi', align: 'right', cell: row => count(row.redemptions) },
  { id: 'rata', header: 'Rata-rata diskon', align: 'right', cell: row => money(averageDiscount(row)) },
  { id: 'kuota', header: 'Kuota terpakai', align: 'right', cell: row => <CodeQuota row={row} /> },
  { id: 'sisa', header: 'Sisa kuota', align: 'right', cell: row => quotaOf(row).remaining },
  { id: 'status', header: 'Status', cell: row => <StatusBadge map={DISCOUNT_CODE_STATUS} value={row.status} /> },
  {
    id: 'nilai', header: 'Total diskon', align: 'right',
    cell: row => <span className="flex justify-end items-center gap-2 font-semibold">
      {money(row.valueGiven)}<ChevronRight className="shrink-0 text-brand-strong" size={16} aria-hidden />
    </span>,
  },
]

interface Props {
  dateFrom: string
  dateTo: string
  today: string
  outletId: string
  scope: string
  canManageCodes: boolean
}

export function DiscountCodeReportTab({ dateFrom, dateTo, today, outletId, scope, canManageCodes }: Props) {
  const [state, setState] = useListState(SCHEMA)
  const page = pageOf(state.hal)
  const query = state.kode
  const status = enumOf<string>(state.status, Object.keys(DISCOUNT_CODE_STATUS), '')
  const error = dateRangeError(dateFrom, dateTo)
  const filtered = !!(query.trim() || status)
  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter kode diskon"
        value={{ dateFrom, dateTo, query, status }}
        reset={{ dateFrom: today, dateTo: today, query: '', status: '' }}
        summary={[query.trim(), statuses.find(([key]) => key === status)?.[1].label ?? '']}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          kode: v.query, status: v.status, hal: 1,
        }, { replace: v.query !== query || v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <ListSearch showLabel label="Cari kode atau promosi" placeholder="Kode atau nama promosi"
            value={v.query} onChange={query => set({ ...v, query })} />
          <Select label="Status saat ini" value={v.status} onChange={e => set({ ...v, status: e.target.value })}>
            <option value="">Semua status</option>
            {statuses.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </Select>
        </>}
        extra={() => <p className="text-[13px] text-ink-700 max-lg:mt-4">{scope} · Berdasarkan hari bisnis penjualan</p>}
      />
      {error ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{error}</p> : (
        <CodeResults key={JSON.stringify([outletId, dateFrom, dateTo, filtered ? 'all' : page])}
          dateFrom={dateFrom} dateTo={dateTo} scope={scope} canManageCodes={canManageCodes}
          page={page} query={query} status={status} filtered={filtered} />
      )}
    </div>
  )
}

interface ResultsProps extends Omit<Props, 'today' | 'outletId'> {
  query: string
  status: string
  page: number
  filtered: boolean
}

function CodeResults({ dateFrom, dateTo, scope, canManageCodes, page, query, status, filtered }: ResultsProps) {
  const [, setState] = useListState(SCHEMA)
  const [selected, setSelected] = useState<string | null>(null)
  // Outlet scope travels via X-Outlet-Id. The parent remounts when the server query changes.
  const load = (p: number, limit: number) => api.listDiscountCodeReport({ dateFrom, dateTo, page: p, limit })
  const rq = usePolledQuery(() => filtered ? allCodePages(load) : load(page, LIMIT), [], filtered ? 60_000 : 12_000)
  const { data = [], summary, meta } = rq.data ?? {}
  const matches = filtered ? filterCodes(data, query, status) : data
  const total = filtered ? matches.length : meta?.total ?? 0
  const limit = filtered ? LIMIT : meta?.limit || LIMIT
  const rows = filtered ? matches.slice((page - 1) * limit, page * limit) : matches
  const detail = selected ? rows.find(row => row.code === selected) : undefined
  if (selected && !detail) setSelected(null)
  const range = reportRangeLabel(dateFrom, dateTo) || (dateFrom ? 'Sejak ' + reportRangeLabel(dateFrom, dateFrom)
    : dateTo ? 'Sampai ' + reportRangeLabel(dateTo, dateTo) : 'Semua tanggal')

  useEffect(() => {
    if (rq.loading || rq.error || !meta || (!filtered && !isAnswerFor(meta, page))) return
    const target = pageToClamp(page, total, limit)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [rq.loading, rq.error, meta, page, total, limit, filtered, setState])

  return (
    <>
      {filtered && <p className="text-sm text-ink-700">Ringkasan mencakup semua kode pada periode ini. Pencarian dan status hanya menyaring tabel.</p>}
      <StatTiles label="Ringkasan seluruh kode" className="report-summary" columns="grid-cols-3"
        tiles={[
          { label: 'Total nilai diskon', value: money(summary?.totalValue) },
          { label: 'Transaksi dengan kode', value: count(summary?.totalRedemptions) },
          { label: 'Kode terpakai', value: count(summary?.distinctCodes) },
        ]} />
      <details className="group text-[13px] text-ink-700">
        <summary className="flex cursor-pointer items-center gap-2 text-brand-strong max-lg:min-h-11">
          <Info size={16} aria-hidden className="shrink-0" />
          Kuota dan status berlaku saat ini di semua outlet.
          <ChevronDown size={15} aria-hidden className="shrink-0 group-open:rotate-180" />
        </summary>
        <p className="mt-2 max-w-4xl leading-relaxed">
          Setiap transaksi dihitung sekali dalam ringkasan meski memakai beberapa kode.
          Nilai diskon hanya mencakup potongan dari kode pada transaksi selesai atau yang direfund sebagian.
          Kuota menghitung pemakaian sejak kode dibuat, termasuk di luar periode laporan.
        </p>
      </details>
      <div className="trx-table">
        <DataTable title="Penukaran kode diskon" titleCount={meta ? total : undefined} caption="Penukaran kode diskon"
          columns={CODE_COLUMNS} rows={rows} rowKey={row => row.code ?? ''}
          rowHeight={66} selectedKey={selected} onRowClick={row => setSelected(row.code ?? null)}
          loading={rq.loading && !rq.data}
          error={rq.error ? `Gagal memuat laporan kode diskon. ${rq.data ? 'Data sebelumnya masih ditampilkan. ' : ''}${rq.error}` : null}
          onRetry={() => void rq.refetch()}
          empty={<EmptyState icon={<Tag />} title={filtered ? 'Tidak ada kode yang sesuai dengan filter' : 'Belum ada penukaran kode pada rentang ini'} />}
          footer={totalPagesOf(total, limit) > 1 ? <ReportPager page={page} total={total} limit={limit} onChange={hal => setState({ hal })} /> : undefined}
        />
      </div>
      {detail && <DiscountCodeDetail row={detail} scope={scope} range={range} canManageCodes={canManageCodes} onClose={() => setSelected(null)} />}
    </>
  )
}
