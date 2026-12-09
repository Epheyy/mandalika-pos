import { useEffect, useState } from 'react'
import type { AppSettings, Order } from '@mandalika/api'
import { exportCutoffLabel, orderExportPager } from './ordersExportPaging'
import { ArrowLeft, ShoppingBag, Search, Download } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { useOutlet } from '../outlet'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { BRAND } from '../lib/brand'
import { paymentFilterOptions } from '../lib/paymentOptions'
import { methodLabel, orderMethodText, orderPaymentCsv, tenderWarningTitle } from '../lib/splitPayment'
import { exportToXLSX, buildExportName } from '../lib/csvUtils'
import { exportScopeOf } from '../lib/outletCoverage'
import { useListState, type ListSchema } from '../lib/router/useListState'
import { useRoute } from '../lib/router/useRoute'
import { Link } from '../lib/router/Link'
import { useLastKnown } from '../lib/useLastKnown'
import { backToRingkasanHash } from './dashboard/ringkasanView'
import { Button } from '../ui/Button'
import { Input, Select, fieldClass } from '../ui/Field'
import { Badge } from '../ui/Badge'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { FilterBar } from '../ui/FilterBar'
import { MessageStrip } from '../ui/MessageStrip'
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
export function OrdersPanel() {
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
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportCutoff, setExportCutoff] = useState<string | null>(null)

  const rangeError = allDates || debouncedQuery.trim() !== '' ? null : dateRangeError(range.dateFrom, range.dateTo)
  const filters = transaksiFilters(range, allDates, { status: fStatus, payment: fPay, q: debouncedQuery })
  const showSummary = canViewSummary(user?.role === 'admin', user?.permissions ?? [])
  const { summary: sq, list: q } = useOrderReport(filters, page, pageSize, outletId, showSummary)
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
  const settingsQ = usePolledQuery<AppSettings>(() => api.getAppSettings(), [], 60000)
  const payMethods = settingsQ.data?.paymentMethods
  const historicalPay = useHistoricalPaymentIds(filters, outletId, showSummary && !rangeError)
  const payOptions = withCurrent(paymentFilterOptions(payMethods, orders, historicalPay), fPay)

  const canRefund = user?.role === 'admin'
  const canVoid = canVoidAny(user)
  const reloadAfterRefund = async () => {
    await Promise.all([q.refetch(), sq.refetch()])
  }

  // The cut-off belongs to the filters it was exported with: drop it as soon as they change.
  useEffect(() => { setExportCutoff(null) }, [range.dateFrom, range.dateTo, allDates, fStatus, fPay, query, outletId])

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
      setExportCutoff(exportCutoffLabel(asOf))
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
    { id: 'struk', header: 'No. struk', cell: (o) => <span className="font-bold whitespace-nowrap">{o.orderNumber}</span> },
    {
      id: 'waktu',
      header: 'Waktu',
      cell: (o) => (
        <span className="text-ink-700 whitespace-nowrap">
          <span data-testid="order-time">{orderTimeLabels(o).main}</span>
          {orderTimeLabels(o).received && <span data-testid="order-received"> · {orderTimeLabels(o).received}</span>}
        </span>
      ),
    },
    { id: 'kasir', header: 'Kasir', cell: (o) => o.cashierName },
    { id: 'pelanggan', header: 'Pelanggan', cell: (o) => o.customerName ?? '–' },
    { id: 'pembayaran', header: 'Pembayaran', cell: (o) => orderMethodText(o, payMethods) },
    { id: 'item', header: 'Item', align: 'right', cell: (o) => o.items.length },
    { id: 'status', header: 'Status', cell: (o) => <OrderStatusCell order={o} /> },
    { id: 'total', header: 'Total', align: 'right', cell: (o) => <span className="font-black">{BRAND.currency.format(o.total)}</span> },
  ]
  const closeDetail = (rowKey: string) => {
    setExpanded(null)
    // The detail unmounts with its Tutup button: focus goes back to the row it belongs to.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row-toggle="${CSS.escape(rowKey)}"]`)?.focus())
  }

  return (
    <div className="space-y-5">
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
      {exportCutoff && !exportError && <p role="status" className="text-sm text-muted">{exportCutoff}</p>}
      {debouncedQuery.trim() !== '' && !allDates && <p className="text-sm text-ink-700">Pencarian mencakup semua tanggal.</p>}

      <FilterBar>
        <FilterBar.Field label="Cari order / kasir / pelanggan" htmlFor="orders-search">
          <div className="relative w-64 max-w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
            <input
              id="orders-search"
              type="text"
              aria-label="Cari order / kasir / pelanggan"
              placeholder="Cari order / kasir / pelanggan..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${fieldClass} h-10 py-0! pl-9`}
            />
          </div>
        </FilterBar.Field>
        <FilterBar.Field label="Dari tanggal" htmlFor="orders-dari">
          <Input
            id="orders-dari"
            type="date"
            aria-label="Dari tanggal"
            value={range.dateFrom}
            max={range.dateTo || undefined}
            disabled={allDates}
            onChange={(e) => setState({ dari: dayToQuery(e.target.value), hal: 1 }, { replace: true })}
            className="w-auto"
          />
        </FilterBar.Field>
        <FilterBar.Field label="Sampai tanggal" htmlFor="orders-sampai">
          <Input
            id="orders-sampai"
            type="date"
            aria-label="Sampai tanggal"
            value={range.dateTo}
            min={range.dateFrom || undefined}
            disabled={allDates}
            onChange={(e) => setState({ sampai: dayToQuery(e.target.value), hal: 1 }, { replace: true })}
            className="w-auto"
          />
        </FilterBar.Field>
        <label className="flex h-10 items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={allDates} onChange={(e) => setState({ semua: e.target.checked, hal: 1 })} />
          Semua tanggal
        </label>
        <FilterBar.Field label="Status" htmlFor="orders-status">
          <Select id="orders-status" value={fStatus} onChange={(e) => setState({ status: e.target.value, hal: 1 })} className="w-auto" aria-label="Filter status">
            <option value="">Semua Status</option>
            <option value="completed">Selesai</option>
            <option value="partially_refunded">Sebagian refund</option>
            <option value="refunded">Refund</option>
            <option value="cancelled">Dibatalkan</option>
          </Select>
        </FilterBar.Field>
        <FilterBar.Field label="Pembayaran" htmlFor="orders-bayar">
          <Select id="orders-bayar" value={fPay} onChange={(e) => setState({ bayar: e.target.value, hal: 1 })} className="w-auto" aria-label="Filter pembayaran">
            <option value="">Semua Pembayaran</option>
            {payOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </FilterBar.Field>
      </FilterBar>
      {fPay.trim() !== '' && (
        <p className="text-xs text-ink-500">{paymentFilterHint(fPay, methodLabel(fPay, payMethods))}</p>
      )}
      {totalLabel && <MessageStrip tone="info">{transaksiTotalNote(fPay)}</MessageStrip>}

      <DataTable
        caption="Daftar transaksi"
        title="Transaksi"
        titleCount={shownTotal}
        titleDescription={totalLabel ? `· ${totalLabel}` : undefined}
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
        onRowClick={(o) => setExpanded(expanded === o.id ? null : o.id)}
        expandedKey={expanded}
        renderExpanded={(o) => (
          <OrderDetailPanel
            order={o}
            methods={payMethods}
            canRefund={canRefund}
            canVoid={canVoid}
            onDone={reloadAfterRefund}
            onClose={() => closeDetail(o.id)}
          />
        )}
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
  )
}

/** The status as a word, plus the warning chips an order can carry. */
function OrderStatusCell({ order: o }: { order: Order }) {
  const warn = 'px-2 py-0.5 text-xs font-bold rounded-lg bg-warn-bg text-warn-strong'
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={badgeTone(o.status)}>{label(o.status)}</Badge>
      {o.discountWarning && <span title={o.discountWarningReason ?? undefined} className={warn}>⚠ Diskon</span>}
      {o.stockWarning && (
        <span title="Ada baris yang melebihi stok atau varian tidak ditemukan saat dijual (lihat Laporan → Stok Minus)" className={warn}>⚠ Stok</span>
      )}
      {o.tenderWarning && <span title={tenderWarningTitle(o.tenderWarningReason)} className={warn}>⚠ Bayar</span>}
      {o.quoteWarning && <span title={quoteWarningTitle(o, BRAND.currency.format)} className={warn}>⚠ Struk</span>}
    </span>
  )
}
