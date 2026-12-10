import { useEffect, useState } from 'react'
import { fetchAllPages } from '@mandalika/api'
import type { Order, Outlet } from '@mandalika/api'
import { exportCutoffLabel, orderExportPager } from '../ordersExportPaging'
import { Download, ShoppingBag, ChevronDown, ChevronUp } from 'lucide-react'
import { api } from '../../api'
import { exportToCSV, buildExportName } from '../../lib/csvUtils'
import { exportScopeOf } from '../../lib/outletCoverage'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { DataTable, type Column } from '../../ui/DataTable'
import { MessageStrip } from '../../ui/MessageStrip'
import { StatTiles } from '../../ui/StatTiles'
import { orderIconClasses, orderStatusLabel, orderStatusTone } from '../../lib/orderStatus'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'
import { orderFilterParams, type OrderFilters } from './orderQuery'
import { breakdownRows, exportDisabledReasons, hasRefundBasis, isNegative, moneyOrDash, refundCsvFields, sharePercent, type BreakdownRow } from './exportSummary'
import { refundCsvRows } from './refundReport'
import { methodLabel, orderPaymentCsv, refundPayoutCsv } from '../../lib/splitPayment'
import { useOrderReport } from './useOrderReport'
import { useListState } from '../../lib/router/useListState'
import { PAGING_SCHEMA, isAnswerFor, pageOf, pageSizeOf, pageToClamp } from './reportFilters'
import { csvDateTime, orderTimeCsv, orderTimeLabels, pointsRedemptionCell } from '../orderTimes'

const statusBadge = (st: string) => <Badge tone={orderStatusTone(st)}>{orderStatusLabel(st)}</Badge>

interface ExportTabProps {
  filters: OrderFilters
  outletId: string | null | undefined
  /** The outlet the server scopes to (choice, else home); names the export. null = all outlets. */
  activeOutletId: string | null
  outlets: Outlet[]
  /** Configured methods, to label payment lines; absent = raw ids. */
  paymentMethods?: ReadonlyArray<{ id: string; label: string }>
}

/** Laporan > Ekspor: server totals + one server-paged page of orders; the CSV pages
 * the whole filtered set on click instead of keeping every order in the browser. */
export function ExportTab({ filters, outletId, activeOutletId, outlets, paymentMethods }: ExportTabProps) {
  // Paging is URL state; the hub remounts this tab on a filter change and sets hal back to 1 in the same patch.
  const [paging, setPaging] = useListState(PAGING_SCHEMA)
  const page = pageOf(paging.hal)
  const pageSize = pageSizeOf(paging.per)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportCutoff, setExportCutoff] = useState<string | null>(null)
  const { summary: sq, list: lq } = useOrderReport(filters, page, pageSize, outletId)
  // The cut-off belongs to the filters it was exported with: drop it as soon as they change.
  const filterKey = JSON.stringify([filters, outletId])
  useEffect(() => { setExportCutoff(null) }, [filterKey])

  const summary = sq.data
  const orders = lq.data?.data ?? []
  const total = lq.data?.meta?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // A page past the end (a stale link) moves to the last page.
  useEffect(() => {
    if (lq.loading || lq.error || !lq.data || !isAnswerFor(lq.data.meta, page, pageSize)) return
    const target = pageToClamp(page, total, pageSize)
    if (target !== null) setPaging({ hal: target }, { replace: true })
  }, [lq.loading, lq.error, lq.data, page, total, pageSize, setPaging])
  const outletName = (oid: string) => outlets.find((o) => o.id === oid)?.name || oid

  const csvRows = (all: Order[]) =>
    all.map((o) => {
      const rf = refundCsvFields(o)
      return {
      'No. Order': o.orderNumber,
      ...orderTimeCsv(o),
      'Waktu Refund': csvDateTime(rf.refundedAt),
      'Hari Refund': rf.refundBusinessDate ?? '',
      Kasir: o.cashierName,
      Salesman: o.salesmanName || '-',
      Pelanggan: o.customerName || '-',
      Item: o.items.map((i) => `${i.productName} ${i.variantSize} x${i.quantity}`).join('; '),
      Subtotal: o.subtotal,
      Diskon: o.discountAmount,
      'Tukar Poin': pointsRedemptionCell(o),
      Pajak: o.taxAmount,
      'Biaya Tambahan': o.surchargeAmount ?? 0,
      Total: o.total,
      'Jumlah Refund': rf.amount,
      // A split sale lists its lines ("QRIS 751.000; Tunai 500.000"); 'Metode Refund' is where the
      // money went back (the refund's own method), which can differ from how the sale was paid.
      'Metode Bayar': orderPaymentCsv(o, paymentMethods),
      'Metode Refund': refundPayoutCsv(o, paymentMethods),
      Status: o.status,
      Catatan: o.notes || '',
      'Alasan Refund': rf.reason,
      Outlet: outletName(o.outletId),
      }
    })

  const exportName = (prefix: string) =>
    buildExportName(prefix, [
      exportScopeOf(activeOutletId, outlets.find((o) => o.id === activeOutletId)?.name ?? null),
      filters.status || undefined,
      filters.payment || undefined,
      filters.dateFrom ? `dari-${filters.dateFrom}` : 'semua-tanggal',
      filters.dateTo ? `sd-${filters.dateTo}` : undefined,
    ])

  /** Pages the whole filtered set and downloads it: orders by sale day, or one row per refund
   * (same builder as Laporan > Refund) by refund day. */
  const runExport = async (basis: 'sale' | 'refund') => {
    setExporting(true)
    setExportError(null)
    try {
      if (basis === 'refund') {
        const all = await fetchAllPages((p, limit) =>
          api.listRefundReport({ dateFrom: filters.dateFrom, dateTo: filters.dateTo, outletId: outletId || undefined, page: p, limit }))
        exportToCSV(refundCsvRows(all), exportName('laporan-refund'))
      } else {
        const { rows, asOf } = await orderExportPager(api, orderFilterParams(filters))
        const all: Order[] = rows
        setExportCutoff(exportCutoffLabel(asOf))
        exportToCSV(csvRows(all), exportName('laporan-transaksi'))
      }
    } catch (e: unknown) {
      setExportError(e instanceof Error ? e.message : 'Gagal mengekspor data lengkap.')
    } finally {
      setExporting(false)
    }
  }

  const error = sq.error || lq.error
  const rows = summary ? breakdownRows(summary) : []
  const reasons = exportDisabledReasons({ exporting, summaryLoading: sq.loading, listLoading: lq.loading, listError: !!lq.error, total })
  const sharedReason = reasons.refund && reasons.refund === reasons.sale ? reasons.refund : null
  const grossTotal = summary?.grossSales ?? 0
  const paymentColumns: Column<BreakdownRow>[] = [
    { id: 'method', header: 'Metode', cell: (r) => <span className="font-bold capitalize">{methodLabel(r.method, paymentMethods)}</span> },
    { id: 'gross', header: 'Kotor', align: 'right', cell: (r) => BRAND.currency.format(r.gross) },
    { id: 'refund', header: 'Refund', align: 'right', cell: (r) => <span className="text-danger">{BRAND.currency.format(r.refunds)}</span> },
    { id: 'net', header: 'Bersih', align: 'right', cell: (r) => <span className={r.net < 0 ? 'font-bold text-danger' : 'font-bold'}>{BRAND.currency.format(r.net)}</span> },
    { id: 'share', header: 'Porsi', align: 'right', cell: (r) => `${sharePercent(r.gross, grossTotal)}%` },
  ]

  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-danger">
          Gagal memuat data. Data sebelumnya mungkin ditampilkan. {error}
        </p>
      )}
      {exportError && <p role="alert" className="text-sm text-danger">{exportError}</p>}
      {exportCutoff && !exportError && <p role="status" className="text-sm text-muted">{exportCutoff}</p>}
      {(sq.loading || lq.loading) && <p role="status">Memuat data…</p>}
      {summary && (
        <StatTiles
          tiles={[
            { label: 'Penjualan kotor', value: moneyOrDash(summary.grossSales, BRAND.currency.format), note: summary.grossOrders === undefined ? undefined : `${summary.grossOrders} penjualan` },
            { label: 'Refund pada hari refund', value: hasRefundBasis(summary) ? BRAND.currency.format(summary.totalRefunds) : '–', note: hasRefundBasis(summary) ? `${summary.refundedOrders} refund` : undefined },
            { label: 'Penjualan bersih', value: moneyOrDash(summary.netSales, BRAND.currency.format), negative: isNegative(summary.netSales) },
            { label: 'Jumlah transaksi', value: String(summary.totalOrders) },
          ]}
        />
      )}
      {/* The refund CSV pages api.listRefundReport by date range and outlet only (see runExport): status and payment filters do not reach it. */}
      <MessageStrip tone="info">
        Refund dihitung pada hari refund, bukan hari penjualan. Daftar di bawah memakai hari penjualan. CSV refund memakai rentang tanggal dan outlet saja.
      </MessageStrip>
      {/* Outside the summary guard: each CSV button needs its own data, not the summary. */}
      <DataTable
        title="Rincian pembayaran"
        caption="Rincian pembayaran"
        columns={paymentColumns}
        rows={rows}
        rowKey={(r) => r.method}
        loading={sq.loading && !summary}
        error={!summary && sq.error ? 'Rincian pembayaran gagal dimuat.' : null}
        empty={summary ? <p className="px-4 py-6 text-sm text-ink-500">Belum ada pembayaran pada rentang ini</p> : undefined}
        titleDescription={
          (reasons.refund || reasons.sale) && (
            <span className="text-ink-700">
              {sharedReason ? (
                <span id="export-hint">{sharedReason}</span>
              ) : (
                <>
                  {reasons.refund && <span id="export-refund-hint">Unduh CSV refund: {reasons.refund} </span>}
                  {reasons.sale && <span id="export-sale-hint">Unduh CSV: {reasons.sale}</span>}
                </>
              )}
            </span>
          )
        }
        titleActions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void runExport('refund')}
              disabled={!!reasons.refund}
              aria-describedby={reasons.refund ? (sharedReason ? 'export-hint' : 'export-refund-hint') : undefined}
              icon={<Download className="w-4 h-4" />}
            >
              {exporting ? 'Menyiapkan…' : 'Unduh CSV refund'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void runExport('sale')}
              disabled={!!reasons.sale}
              aria-describedby={reasons.sale ? (sharedReason ? 'export-hint' : 'export-sale-hint') : undefined}
              icon={<Download className="w-4 h-4" />}
            >
              {exporting ? 'Menyiapkan…' : 'Unduh CSV'}
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100">
          <p className="text-sm font-bold text-ink-700">{total} transaksi</p>
        </div>
        {orders.length === 0 ? (
          <EmptyState icon={<ShoppingBag />} title="Tidak ada transaksi" />
        ) : (
          <div className="divide-y divide-gray-50">
            {orders.map((o) => (
              <div key={o.id}>
                <div className="px-5 py-3 flex items-center gap-3 hover:bg-gray-50 cursor-pointer" role="button" tabIndex={0} onClick={() => setExpanded(expanded === o.id ? null : o.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(expanded === o.id ? null : o.id) } }}>
                  <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${orderIconClasses(o.status).tile}`}>
                    <ShoppingBag className={`w-4 h-4 ${orderIconClasses(o.status).glyph}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 text-sm">{o.orderNumber}</p>
                    <p className="text-xs text-ink-500">
                      {orderTimeLabels(o).main}{orderTimeLabels(o).received ? ` · ${orderTimeLabels(o).received}` : ''} · {o.cashierName}
                      {o.customerName && ` · ${o.customerName}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {statusBadge(o.status)}
                    <p className="font-black text-gray-900 text-sm">{BRAND.currency.format(o.total)}</p>
                    {expanded === o.id ? <ChevronUp className="w-4 h-4 text-ink-500" /> : <ChevronDown className="w-4 h-4 text-ink-500" />}
                  </div>
                </div>
                {expanded === o.id && (
                  <div className="px-5 pb-3 bg-gray-50 border-t border-gray-100">
                    <div className="pt-3 space-y-1">
                      {o.items.map((it, i) => (
                        <div key={`${i}|${it.productId}|${it.variantSize}`} className="flex justify-between text-sm">
                          <span className="text-gray-600">{it.productName} {it.variantSize} ×{it.quantity}</span>
                          <span className="font-bold text-gray-900">{BRAND.currency.format(it.subtotal)}</span>
                        </div>
                      ))}
                      <div className="border-t border-gray-200 pt-2 flex justify-between font-black text-gray-900">
                        <span>Total</span><span>{BRAND.currency.format(o.total)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {total > 0 && (
          <div className="px-5 py-3 border-t border-gray-100">
            <Pagination
              page={page}
              totalPages={totalPages}
              total={total}
              onChange={(p) => setPaging({ hal: p })}
              pageSize={pageSize}
              onPageSizeChange={(n) => setPaging({ per: n, hal: 1 })}
            />
          </div>
        )}
      </Card>
    </>
  )
}
