import { useEffect, useState } from 'react'
import type { AppSettings, Order, Outlet } from '@mandalika/api'
import { exportCutoffLabel, orderExportPager } from './ordersExportPaging'
import { ArrowLeft, ShoppingBag, ChevronRight, Download, Info } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { useOutlet } from '../outlet'
import { BRAND } from '../lib/brand'
import { paymentFilterOptions } from '../lib/paymentOptions'
import { customerWarningTitle } from '../lib/customerWarning'
import { methodLabel, orderMethodText, orderPaymentCsv, tenderWarningTitle } from '../lib/splitPayment'
import { exportToXLSX, buildExportName } from '../lib/csvUtils'
import { exportScopeOf } from '../lib/outletCoverage'
import { useListState, type ListSchema } from '../lib/router/useListState'
import { useRoute } from '../lib/router/useRoute'
import { Link } from '../lib/router/Link'
import { useLastKnown } from '../lib/useLastKnown'
import { useOpenRow } from '../lib/openRow'
import { backToRingkasanHash } from './dashboard/ringkasanView'
import { Button } from '../ui/Button'
import { TransactionFilters } from './orders/TransactionFilters'
import { Badge } from '../ui/Badge'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { Pagination } from '../ui/Pagination'
import { canViewSummary, lastDaysRange, orderFilterParams, paymentFilterHint, transaksiFilters, transaksiTotalLabel, transaksiTotalNote } from './reports/orderQuery'
import { useOrderReport } from './reports/useOrderReport'
import { useUrlSearchText } from './reports/useUrlSearchText'
import { useHistoricalPaymentIds } from './reports/useHistoricalPaymentIds'
import { PAGING_SCHEMA, PAGE_SIZES, dateRangeError, dayOf, dayToQuery, enumOf, pageOf, isAnswerFor, pageSizeOf, pageToClamp, paymentOf, withCurrent } from './reports/reportFilters'
import { orderStatusLabel, orderStatusTone } from '../lib/orderStatus'
import { OrderDetailPanel } from './orders/OrderDetailPanel'
import { canVoidAny } from '../lib/navAccess'
import { quoteWarningTitle } from './quoteDisplay'
import { orderTimeCsv, orderTimeLabels, pointsRedemptionCell } from './orderTimes'

const badgeTone = orderStatusTone

const label = orderStatusLabel

const TRANSAKSI_STATUSES = ['completed', 'partially_refunded', 'refunded', 'cancelled'] as const

interface OrdersListState {
  q: string
  status: string
  bayar: string
  dari: string
  sampai: string
  semua: boolean
  hal: number
  per: number
  [key: string]: string | number | boolean
}

// dari/sampai default to '' = today (D-108, the same default as every other Laporan tab), resolved when read (a module constant would go stale past midnight).
const ORDERS_SCHEMA: ListSchema<OrdersListState> = {
  q: { key: 'q', default: '' },
  status: { key: 'status', default: '' },
  bayar: { key: 'bayar', default: '' },
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  semua: { key: 'semua', default: false },
  hal: PAGING_SCHEMA.hal,
  per: PAGING_SCHEMA.per,
}

/** The transactions list/table/search/refund UI — no page header. */
export function OrdersPanel({ outlets, payMethods }: { outlets: Outlet[]; payMethods?: AppSettings['paymentMethods'] }) {
  const { user } = useAuth()
  const { outletId, activeOutletId, activeOutletName } = useOutlet()
  // Every filter, the date window and the page live in the URL (#/laporan/transaksi?status=refunded&hal=2).
  const [state, setState] = useListState(ORDERS_SCHEMA)
  // Opened from Ringkasan's "Lihat transaksi": asal/periode ride in the URL (so a reload or a filter change keeps the way back).
  const backToRingkasan = backToRingkasanHash(useRoute().query)
  const fStatus = enumOf<string>(state.status, TRANSAKSI_STATUSES, '')
  const fPay = paymentOf(state.bayar)
  // Default window: today (D-108); "Semua tanggal" lifts the date bounds (search then spans all dates).
  // A cleared date input stays cleared (unbounded) rather than snapping back to the default.
  // Once per mount: rolling over at midnight would change the query under an open refund form.
  const [defaultRange] = useState(() => lastDaysRange(1))
  const range = { dateFrom: dayOf(state.dari, defaultRange.dateFrom), dateTo: dayOf(state.sampai, defaultRange.dateTo) }
  const allDates = state.semua
  const page = pageOf(state.hal)
  const pageSize = pageSizeOf(state.per)
  // Typing replaces the entry (one per keystroke would bury Back). The live text feeds Export, the URL value the list.
  const [query, setQuery] = useUrlSearchText(state.q, (q) => setState({ q, hal: 1 }, { replace: true }))
  const debouncedQuery = state.q
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportCutoff, setExportCutoff] = useState<{ scope: string; label: string } | null>(null)

  const rangeError = allDates || debouncedQuery.trim() !== '' ? null : dateRangeError(range.dateFrom, range.dateTo)
  const filters = transaksiFilters(range, allDates, { status: fStatus, payment: fPay, q: debouncedQuery })
  const showSummary = canViewSummary(user?.role === 'admin', user?.permissions ?? [])
  const { summary: sq, list: q } = useOrderReport(filters, page, pageSize, outletId, showSummary, !rangeError)
  const orders = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  // Both keep their last answer while a poll refetches for a new page, so the title does not blink.
  const filterSig = JSON.stringify([filters, outletId])
  const shownTotal = useLastKnown(q.data ? total : undefined, filterSig, q.data)
  const shownSales = useLastKnown(showSummary ? sq.data?.totalSales : undefined, filterSig, sq.data)
  const totalLabel = transaksiTotalLabel(shownSales, (n) => BRAND.currency.format(n))
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // A page past the end (the last row refunded away, a stale link) moves to the last page instead of showing an empty list.
  useEffect(() => {
    if (q.loading || q.error || !q.data || !isAnswerFor(q.data.meta, page, pageSize)) return
    const target = pageToClamp(page, total, pageSize)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [q.loading, q.error, q.data, page, total, pageSize, setState])
  const historicalPay = useHistoricalPaymentIds(filters, outletId, showSummary && !rangeError)
  const payOptions = withCurrent(paymentFilterOptions(payMethods, orders, historicalPay), fPay)

  const outletNames = new Map(outlets.map(o => [o.id, o.name]))
  // The opened order outlives the 12 s reload: when a reload moves it off this page it stays open (as its last known
  // copy, marked stale) so a typed refund or void is not lost; while the list has it, the fresh row is shown.
  // A different filter or outlet closes it; a different page does not (the typed form is kept).
  const { row: detail, stale: detailStale, open: openOrder, close: closeOrder } = useOpenRow(orders, filterSig)
  const canRefund = user?.role === 'admin'
  const canVoid = canVoidAny(user)
  // After a refund or void the panel loads that order again and shows its final state, even when the row left the list.
  const reloadAfterRefund = async () => {
    await Promise.all([q.refetch(), sq.refetch()])
  }

  // The cut-off belongs to the filters it was exported with: drop it as soon as they change.
  const exportScope = JSON.stringify([range.dateFrom, range.dateTo, allDates, fStatus, fPay, query, outletId])

  // Detailed export for analysts: one row per order with the discount source
  // (promotion name / code / manual) and structured discount fields. Pages the whole
  // filtered set on click.
  const handleExport = async () => {
    setExportBusy(true)
    setExportError(null)
    try {
      // The live search text, not the 300 ms debounced one, so Export matches what was typed.
      if (query.trim() === '' && !allDates && dateRangeError(range.dateFrom, range.dateTo)) return
      const params = orderFilterParams(transaksiFilters(range, allDates, { status: fStatus, payment: fPay, q: query }))
      const { rows: all, asOf } = await orderExportPager(api, params)
      const cutoff = exportCutoffLabel(asOf)
      setExportCutoff(cutoff ? { scope: exportScope, label: cutoff } : null)
      const rows = all.map((o) => ({
        'No. Order': o.orderNumber,
        ...orderTimeCsv(o),
        Status: label(o.status),
        Pembayaran: orderPaymentCsv(o, payMethods),
        Kasir: o.cashierName,
        Pelanggan: o.customerName ?? '',
        'Jumlah Item': o.items.reduce((s, it) => s + it.quantity, 0),
        Subtotal: o.subtotal,
        Diskon: o.discountAmount,
        'Sumber Diskon': o.discountLabel ?? o.discountCode ?? '',
        'Tipe Diskon': o.discountType ?? '',
        'Nilai Diskon': o.discountValue ?? '',
        'Rincian Diskon': (o.discountBreakdown ?? [])
          .map((d) => `${d.label}: ${d.amount}`)
          .join('; '),
        'Tukar Poin': pointsRedemptionCell(o),
        Pajak: o.taxAmount,
        'Biaya Tambahan': o.surchargeAmount ?? 0,
        Total: o.total,
      }))
      const scope = exportScopeOf(activeOutletId, activeOutletName)
      const name = buildExportName('transaksi', [scope, fStatus || undefined, fPay || undefined, query.trim() || undefined])
      exportToXLSX(rows, name)
    } catch (e: unknown) {
      setExportError(e instanceof Error ? e.message : 'Gagal mengekspor data lengkap.')
    } finally {
      setExportBusy(false)
    }
  }

  const columns: Column<Order>[] = [
    {
      id: 'struk', header: 'No. struk',
      cell: o => {
        const time = orderTimeLabels(o)
        return (
          <span className="block py-1.5">
            <span className="block font-semibold text-brand-strong wrap-anywhere">{o.orderNumber}</span>
            <span data-testid="order-time" className="block text-xs text-ink-500 mt-0.5">{time.main}</span>
            {time.received && <span data-testid="order-received" className="block text-xs text-ink-500">{time.received}</span>}
            <span className="trx-compact mt-1 text-xs text-ink-700">{o.cashierName}{!activeOutletId && outletNames.has(o.outletId) && ' · ' + outletNames.get(o.outletId)}</span>
          </span>
        )
      },
    },
    { id: 'kasir', header: 'Kasir', cell: o => <>
      {o.cashierName}
      {!activeOutletId && <span className="block text-xs text-ink-500">{outletNames.get(o.outletId)}</span>}
    </> },
    { id: 'pelanggan', header: 'Pelanggan', cell: o => o.customerName || '—' },
    { id: 'pembayaran', header: 'Pembayaran', cell: o => orderMethodText(o, payMethods) },
    { id: 'item', header: 'Item', align: 'right', cell: o => o.items.reduce((n, item) => n + item.quantity, 0) },
    { id: 'status', header: 'Status', cell: o => <OrderStatusCell order={o} /> },
    { id: 'total', header: 'Total struk', align: 'right', cell: o => (
      <div className="flex items-center justify-end gap-2">
        <div className="min-w-0">
          <span className="font-semibold">{BRAND.currency.format(o.total)}</span>
          <span className="trx-compact text-xs text-ink-500">{orderMethodText(o, payMethods)}</span>
        </div>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-brand" />
      </div>
    ) },
  ]

  return (
    <div className="space-y-4">
      {backToRingkasan && (
        <Link
          to={backToRingkasan}
          className="inline-flex min-h-6 items-center gap-1 rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Ringkasan
        </Link>
      )}
      {(q.error || sq.error) && <p role="alert" className="text-sm text-danger">Gagal memuat data. Data sebelumnya mungkin ditampilkan. {q.error || sq.error}</p>}
      {exportError && <p role="alert" className="text-sm text-danger">{exportError}</p>}
      {exportCutoff?.scope === exportScope && !exportError && <p role="status" className="text-sm text-ink-500">{exportCutoff.label}</p>}
      <TransactionFilters
        value={{ ...range, q: query, status: fStatus, bayar: fPay, semua: allDates }}
        today={defaultRange.dateFrom}
        payments={payOptions}
        onChange={({ q: search, dateFrom, dateTo, ...rest }) => {
          if (search !== undefined) setQuery(search)
          if (!Object.keys(rest).length && dateFrom === undefined && dateTo === undefined) return
          setState({
            ...rest, hal: 1,
            ...(search !== undefined && { q: search }),
            ...(dateFrom !== undefined && { dari: dateFrom === defaultRange.dateFrom ? '' : dayToQuery(dateFrom) }),
            ...(dateTo !== undefined && { sampai: dateTo === defaultRange.dateTo ? '' : dayToQuery(dateTo) }),
          }, { replace: dateFrom !== undefined || dateTo !== undefined }) // a date edit must not bury Back
        }}
      />
      {fPay.trim() !== '' && (
        <p className="text-xs text-ink-500">{paymentFilterHint(fPay, methodLabel(fPay, payMethods))}</p>
      )}
      {totalLabel && !rangeError && (
        <details className="text-[13px] text-ink-700">
          <summary className="inline-flex min-h-7 items-center gap-2 cursor-pointer text-brand-strong">
            <Info className="shrink-0" size={16} aria-hidden="true" />
            {fPay && fPay !== 'split' ? 'Total mengikuti metode pembayaran yang dipilih.' : 'Total sudah dikurangi refund dan tidak termasuk transaksi yang dibatalkan.'}
          </summary>
          <p className="mt-1 max-w-4xl leading-relaxed">{transaksiTotalNote(fPay)}</p>
        </details>
      )}

      <div className="trx-table">
        <DataTable
          caption="Daftar transaksi"
          title="Transaksi"
          rowHeight={64}
          titleCount={rangeError ? undefined : shownTotal}
          titleDescription={!rangeError && totalLabel ? `· ${totalLabel}` : undefined}
          titleActions={
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => void handleExport()}
              disabled={exportBusy || q.loading || !!q.error || total === 0 || !!rangeError}
              icon={<Download className="w-4 h-4" />}
            >
              Unduh Excel
            </Button>
          }
          columns={columns}
          rows={rangeError ? [] : orders}
          rowKey={(o) => o.id}
          loading={!rangeError && q.loading}
          empty={
            rangeError ? (
              <p role="alert" data-testid="range-error" className="px-5 py-8 text-sm text-danger">{rangeError}</p>
            ) : (
              <EmptyState icon={<ShoppingBag />} title="Tidak ada transaksi" />
            )
          }
          onRowClick={openOrder}
          selectedKey={detail?.id ?? null}
          footer={
            total > 0 ? (
              <Pagination
                page={page}
                totalPages={totalPages}
                total={total}
                onChange={(p) => setState({ hal: p })}
                pageSize={pageSize}
                onPageSizeChange={(n) => setState({ per: n, hal: 1 })}
                pageSizes={[...PAGE_SIZES]}
              />
            ) : undefined
          }
        />
      </div>
      {detail && (
        <OrderDetailPanel
          key={detail.id}
          order={detail}
          outletName={outletNames.get(detail.outletId) ?? activeOutletName}
          methods={payMethods}
          canRefund={canRefund}
          canVoid={canVoid}
          onDone={reloadAfterRefund}
          stale={detailStale}
          onClose={closeOrder}
        />
      )}
    </div>
  )
}

/** The status as a word, plus the warning chips an order can carry. */
export function OrderStatusCell({ order: o }: { order: Order }) {
  const warn = 'px-2 py-0.5 text-xs font-bold rounded-lg bg-warn-bg text-warn-strong'
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={badgeTone(o.status)}>{label(o.status)}</Badge>
      {o.discountWarning && <span title={o.discountWarningReason ?? undefined} className={warn}>⚠ Diskon</span>}
      {o.stockWarning && (
        <span title="Ada baris yang melebihi stok atau varian tidak ditemukan saat dijual (lihat Laporan → Stok Minus)" className={warn}>⚠ Stok</span>
      )}
      {o.customerWarningReason && <span title={customerWarningTitle(o.customerWarningReason)} className={warn}>⚠ Pelanggan</span>}
      {o.tenderWarning && <span title={tenderWarningTitle(o.tenderWarningReason)} className={warn}>⚠ Bayar</span>}
      {o.quoteWarning && <span title={quoteWarningTitle(o, BRAND.currency.format)} className={warn}>⚠ Struk</span>}
    </span>
  )
}
