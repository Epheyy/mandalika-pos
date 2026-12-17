import { useEffect, useState } from 'react'
import { fetchAllPages } from '@mandalika/api'
import type { AppSettings, RefundReport } from '@mandalika/api'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { methodLabel } from '../../lib/splitPayment'
import { BRAND } from '../../lib/brand'
import { buildExportName, exportToCSV } from '../../lib/csvUtils'
import { Badge } from '../../ui/Badge'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { RefundDetailPanel } from './RefundDetailPanel'
import { RefundFilters } from './RefundFilters'
import { Pagination } from '../../ui/Pagination'
import { StatTiles } from '../../ui/StatTiles'
import { wrapMoney } from '../../ui/wrapMoney'
import { useListState, type ListSchema } from '../../lib/router/useListState'
import { PAGING_SCHEMA, dateRangeError, dayToQuery, enumOf, isAnswerFor, pageOf, pageSizeOf, pageToClamp, totalPagesOf } from './reportFilters'
import {
  REFUND_FLAG_OPTIONS, claimedIfDifferent, flagLabel, flagTone, formatRefundTime,
  refundCsvRows, saleOutletLabel, scopeLabel, type RefundFlagFilter,
} from './refundReport'

type RefundRow = RefundReport['data'][number]

interface RefundListState {
  dari: string
  sampai: string
  tanda: string
  hal: number
  per: number
  [key: string]: string | number
}

const REFUND_SCHEMA: ListSchema<RefundListState> = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  tanda: { key: 'tanda', default: '' },
  hal: PAGING_SCHEMA.hal,
  per: PAGING_SCHEMA.per,
}

const REFUND_FLAGS = REFUND_FLAG_OPTIONS.map((o) => o.value)

const refundColumns = (methods?: AppSettings['paymentMethods']): Column<RefundRow>[] => [
  {
    id: 'struk', header: 'No. struk',
    cell: r => (
      <span className="block py-2">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold text-brand-strong">{r.orderNumber}</span>
          <span className="text-xs text-ink-700">Refund ke-{r.seq}</span>
        </span>
        <span className="block text-xs text-ink-500 mt-1">{formatRefundTime(r.refundedAt)}</span>
        <span className="trx-compact text-xs text-ink-700 mt-1">{r.outletName}</span>
      </span>
    ),
  },
  {
    id: 'outlet', header: 'Outlet refund',
    cell: r => (
      <>
        {r.outletName}
        {saleOutletLabel(r) && <span className="block text-xs text-ink-500 mt-1">Penjualan di {saleOutletLabel(r)}</span>}
      </>
    ),
  },
  { id: 'oleh', header: 'Diproses oleh', cell: r => r.refundedByName || '—' },
  { id: 'alasan', header: 'Alasan', cell: r => <span className="line-clamp-2">{r.reason || '—'}</span> },
  { id: 'metode', header: 'Metode', cell: r => methodLabel(r.paymentMethod, methods) },
  {
    id: 'peringatan', header: 'Peringatan',
    cell: r => r.amountWarning
      ? <Badge tone={flagTone(r.amountWarning)} className="inline-block">{flagLabel(r.amountWarning)}</Badge>
      : <span className="text-ink-500" aria-label="Tanpa peringatan">—</span>,
  },
  {
    id: 'jumlah', header: 'Nominal refund', align: 'right',
    cell: r => {
      const claim = claimedIfDifferent(r)
      // A valid tablet claim can become the recorded amount even when it differs from the calculation.
      const comparison = claim !== null ? `Klaim ${BRAND.currency.format(claim)}`
        : r.computedAmount !== r.amount ? `Sistem ${BRAND.currency.format(r.computedAmount)}` : null
      return (
        <div className="flex items-center justify-end gap-2">
          <div>
            <span className="font-semibold">{BRAND.currency.format(r.amount)}</span>
            {comparison && <span className="block text-xs text-ink-500 mt-1">{comparison}</span>}
            <span className="block text-xs text-ink-500 mt-1">{scopeLabel(r.scope)}</span>
          </div>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-brand" />
        </div>
      )
    },
  },
]

interface RefundReportTabProps {
  dateFrom: string
  dateTo: string
  outletId: string
  today: string
  methods?: AppSettings['paymentMethods']
}

export function RefundReportTab({ dateFrom, dateTo, outletId, today, methods }: RefundReportTabProps) {
  const [state, setState] = useListState(REFUND_SCHEMA)
  const flag = enumOf<RefundFlagFilter>(state.tanda, REFUND_FLAGS, '')
  const error = dateRangeError(dateFrom, dateTo)
  return (
    <div className="space-y-5">
      <RefundFilters value={{ dateFrom, dateTo, flag }} today={today}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          tanda: v.flag, hal: 1,
        }, { replace: v.dateFrom !== dateFrom || v.dateTo !== dateTo })} />
      {error ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{error}</p> : (
        <RefundResults key={JSON.stringify([dateFrom, dateTo, outletId, flag])}
          dateFrom={dateFrom} dateTo={dateTo} outletId={outletId} methods={methods} flag={flag} />
      )}
    </div>
  )
}

// Remount the results alone when the scope changes. Date field focus survives and stale totals cannot leak across scopes.
function RefundResults({ dateFrom, dateTo, outletId, methods, flag }: Omit<RefundReportTabProps, 'today'> & { flag: RefundFlagFilter }) {
  const [state, setState] = useListState(REFUND_SCHEMA)
  const page = pageOf(state.hal)
  const pageSize = pageSizeOf(state.per)
  const [selected, setSelected] = useState<string | null>(null)
  const filters = { dateFrom, dateTo, outletId: outletId || undefined, flag: flag || undefined }
  const rq = usePolledQuery<RefundReport>(
    () => api.listRefundReport({ ...filters, page, limit: pageSize }),
    [dateFrom, dateTo, outletId, flag, page, pageSize],
  )

  const rows = rq.data?.data ?? []
  const detail = rows.find(r => r.id === selected)
  if (selected && !detail) setSelected(null)
  const summary = rq.data?.summary
  const total = rq.data?.meta?.total ?? 0
  const totalPages = totalPagesOf(total, pageSize)

  // A page past the end (a stale link) moves to the last page.
  useEffect(() => {
    if (rq.loading || rq.error || !rq.data || !isAnswerFor(rq.data.meta, page, pageSize)) return
    const target = pageToClamp(page, total, pageSize)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [rq.loading, rq.error, rq.data, page, total, pageSize, setState])

  // A failed export is shown by the ExportButton itself (it keeps the server's message).
  const runExport = async () => {
    const all = await fetchAllPages((p, limit) => api.listRefundReport({ ...filters, page: p, limit }))
    exportToCSV(refundCsvRows(all), buildExportName('laporan-refund', [dateFrom, dateTo, flag]))
  }

  return (
    <>
      <StatTiles
        label="Ringkasan refund"
        className={summary?.flaggedCount ? 'report-summary has-warnings' : 'report-summary'}
        columns="grid-cols-3"
        tiles={[
          { label: 'Jumlah refund', value: summary ? summary.count.toLocaleString('id-ID') : '—' },
          { label: 'Total refund', value: summary ? wrapMoney(BRAND.currency.format(summary.totalAmount)) : '—' },
          { label: 'Ada peringatan', value: summary ? summary.flaggedCount.toLocaleString('id-ID') : '—' },
        ]}
      />
      <div className="trx-table">
        <DataTable
          title="Daftar refund"
          caption="Daftar refund"
          rowHeight={66}
          selectedKey={selected}
          onRowClick={r => setSelected(r.id)}
          titleActions={
            <ExportButton
              qualifier="refund"
              rowCount={rq.data ? total : null}
              filterSummary={[dateFrom && `dari ${dateFrom}`, dateTo && `sampai ${dateTo}`, flag && `peringatan ${REFUND_FLAG_OPTIONS.find((o) => o.value === flag)?.label ?? flag}`].filter(Boolean) as string[]}
              disabled={rq.loading || !!rq.error}
              onExport={runExport}
            />
          }
          columns={refundColumns(methods)}
          rows={rows}
          rowKey={(r) => r.id}
          loading={rq.loading && !rq.data}
          error={rq.error ? `Gagal memuat data. Data sebelumnya mungkin ditampilkan. ${rq.error}` : null}
          onRetry={() => void rq.refetch()}
          empty={<EmptyState icon={<RotateCcw />} title={flag ? 'Tidak ada refund dengan peringatan ini' : 'Belum ada refund pada rentang ini'} />}
          footer={
            total > 0 ? (
              <Pagination
                page={page}
                totalPages={totalPages}
                total={total}
                onChange={(p) => setState({ hal: p })}
                pageSize={pageSize}
                onPageSizeChange={(n) => setState({ per: n, hal: 1 })}
              />
            ) : undefined
          }
        />
      </div>
      {detail && <RefundDetailPanel row={detail} methods={methods} onClose={() => setSelected(null)} />}
    </>
  )
}
