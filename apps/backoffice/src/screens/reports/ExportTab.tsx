import { useEffect, useRef, useState } from 'react'
import { fetchAllPages } from '@mandalika/api'
import type { Order, Outlet } from '@mandalika/api'
import { exportCutoffLabel, orderExportPager } from '../ordersExportPaging'
import { Download, ShoppingBag } from 'lucide-react'
import { api } from '../../api'
import { exportToCSV, buildExportName } from '../../lib/csvUtils'
import { exportScopeOf } from '../../lib/outletCoverage'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { MessageStrip } from '../../ui/MessageStrip'
import { StatTiles } from '../../ui/StatTiles'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'
import { orderFilterParams, type OrderFilters } from './orderQuery'
import { breakdownRows, exportDisabledReasons, hasRefundBasis, isNegative, moneyOrDash, refundCsvFields, sharePercent, type BreakdownRow } from './exportSummary'
import { refundCsvRows } from './refundReport'
import { isSplitMethodId, methodLabel, orderPaymentCsv, refundPayoutCsv } from '../../lib/splitPayment'
import { useOrderReport } from './useOrderReport'
import { useListState } from '../../lib/router/useListState'
import { PAGING_SCHEMA, isAnswerFor, pageOf, pageSizeOf, pageToClamp } from './reportFilters'
import { csvDateTime, orderTimeCsv, pointsRedemptionCell } from '../orderTimes'
import { wrapMoney } from '../../ui/wrapMoney'
import { previewColumns, renderPreview } from './exportPreview'

type Basis = 'sale' | 'refund'
const money = (amount: number) => wrapMoney(BRAND.currency.format(amount))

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
  const [exporting, setExporting] = useState<Basis | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { summary: sq, list: lq } = useOrderReport(filters, page, pageSize, outletId)
  // The hub remounts this component when the user, filters or outlet change.
  // An older request must never start a download in the new scope.
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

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

  const exportName = (basis: Basis) =>
    buildExportName(basis === 'sale' ? 'laporan-transaksi' : 'laporan-refund', [
      exportScopeOf(activeOutletId, outlets.find((o) => o.id === activeOutletId)?.name ?? null),
      ...(basis === 'sale' ? [filters.status, filters.payment] : []),
      filters.dateFrom ? `dari-${filters.dateFrom}` : 'semua-tanggal',
      filters.dateTo ? `sd-${filters.dateTo}` : undefined,
    ])

  /** Pages the whole filtered set and downloads it: orders by sale day, or one row per refund
   * (same builder as Laporan > Refund) by refund day. */
  const runExport = async (basis: Basis) => {
    setExporting(basis)
    setNotice(null)
    setExportError(null)
    try {
      if (basis === 'refund') {
        const all = await fetchAllPages((p, limit) =>
          api.listRefundReport({ dateFrom: filters.dateFrom, dateTo: filters.dateTo, outletId: outletId || undefined, page: p, limit }))
        if (!active.current) return
        if (!all.length) return setNotice('Tidak ada refund untuk outlet dan tanggal yang dipilih.')
        exportToCSV(refundCsvRows(all), exportName(basis))
        setNotice(`CSV refund disiapkan · ${all.length.toLocaleString('id-ID')} baris`)
      } else {
        const { rows, asOf } = await orderExportPager(api, orderFilterParams(filters))
        if (!active.current) return
        if (!rows.length) return setNotice('Tidak ada transaksi yang sesuai dengan filter.')
        exportToCSV(csvRows(rows), exportName(basis))
        setNotice([`CSV transaksi disiapkan · ${rows.length.toLocaleString('id-ID')} baris`, exportCutoffLabel(asOf)].filter(Boolean).join(' · '))
      }
    } catch (e: unknown) {
      setExportError(e instanceof Error ? e.message : 'Gagal mengekspor data lengkap.')
    } finally {
      setExporting(null)
    }
  }

  const rows = summary ? breakdownRows(summary) : []
  const reasons = exportDisabledReasons({ exporting: !!exporting, summaryLoading: sq.loading, listLoading: lq.loading, listError: !!lq.error, total })
  const sharedReason = reasons.refund && reasons.refund === reasons.sale ? reasons.refund : null
  const grossTotal = summary?.grossSales ?? 0
  const filteredMethod = filters.payment && !isSplitMethodId(filters.payment) ? methodLabel(filters.payment, paymentMethods) : null
  const paymentColumns: Column<BreakdownRow>[] = [
    {
      id: 'method', header: 'Metode', cell: r => (
        <>
          <span className="font-medium">{methodLabel(r.method, paymentMethods)}</span>
          <span className="payment-detail text-xs text-ink-500 mt-1 leading-relaxed">
            Kotor {money(r.gross)} ({sharePercent(r.gross, grossTotal)}%)<br />Refund {money(r.refunds)}
          </span>
        </>
      ),
    },
    { id: 'gross', header: 'Kotor', align: 'right', cell: r => money(r.gross) },
    { id: 'refund', header: 'Refund', align: 'right', cell: r => money(r.refunds) },
    { id: 'net', header: 'Bersih', align: 'right', cell: r => <span className={r.net < 0 ? 'font-semibold text-danger' : 'font-semibold'}>{money(r.net)}</span> },
    { id: 'share', header: 'Porsi', align: 'right', cell: r => `${sharePercent(r.gross, grossTotal)}%` },
  ]

  return (
    <>
      <section aria-label="Unduh CSV" className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] leading-relaxed text-ink-700">
          <p id="sale-scope">CSV transaksi mengikuti semua filter dan mencakup seluruh halaman.</p>
          <p id="refund-scope">CSV refund hanya mengikuti outlet dan tanggal refund.</p>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col">
          <Button onClick={() => void runExport('sale')} loading={exporting === 'sale'} disabled={!!reasons.sale}
            aria-describedby={sharedReason ? 'export-hint' : reasons.sale ? 'export-sale-hint' : 'sale-scope'}
            icon={<Download size={16} aria-hidden />}>Unduh CSV transaksi</Button>
          <Button variant="secondary" onClick={() => void runExport('refund')} loading={exporting === 'refund'} disabled={!!reasons.refund}
            aria-describedby={sharedReason ? 'export-hint' : reasons.refund ? 'export-refund-hint' : 'refund-scope'}
            icon={<Download size={16} aria-hidden />}>Unduh CSV refund</Button>
        </div>
        {(reasons.sale || reasons.refund) && (
          <p role="status" className="basis-full text-[13px] text-ink-700">
            {sharedReason ? <span id="export-hint">{sharedReason}</span> : <>
              {reasons.sale && <span id="export-sale-hint">CSV transaksi · {reasons.sale}</span>}
              {reasons.refund && <span id="export-refund-hint">CSV refund · {reasons.refund}</span>}
            </>}
          </p>
        )}
      </section>
      {exportError && <MessageStrip tone="error">Unduhan gagal. {exportError}</MessageStrip>}
      {notice && <MessageStrip tone="info" role="status" onClose={() => setNotice(null)}>{notice}</MessageStrip>}
      {filteredMethod && (
        <p className="text-[13px] text-ink-700 wrap-anywhere">
          Untuk pembayaran gabungan, ringkasan hanya menghitung bagian {filteredMethod}. Pratinjau dan CSV transaksi menampilkan total struk lengkap.
        </p>
      )}
      {summary && (
        <StatTiles label="Ringkasan transaksi" className="report-summary" columns="grid-cols-2 md:grid-cols-4"
          tiles={[
            { label: 'Penjualan kotor', value: moneyOrDash(summary.grossSales, money), note: summary.grossOrders === undefined ? undefined : `${summary.grossOrders} penjualan` },
            { label: 'Refund pada hari refund', value: hasRefundBasis(summary) ? money(summary.totalRefunds) : '–', note: hasRefundBasis(summary) && summary.refundedOrders != null ? `${summary.refundedOrders} struk dengan refund` : undefined },
            { label: 'Penjualan bersih', value: moneyOrDash(summary.netSales, money), negative: isNegative(summary.netSales), note: 'Kotor dikurangi refund' },
            { label: 'Jumlah transaksi', value: summary.totalOrders?.toLocaleString('id-ID') ?? '–', note: 'Tanpa refund penuh' },
          ]}
        />
      )}
      <div className="export-payments">
        <DataTable
          title="Rincian pembayaran" caption="Rincian pembayaran"
          titleDescription="Porsi dari penjualan kotor"
          columns={paymentColumns} rows={rows} rowKey={r => r.method}
          loading={sq.loading && !summary}
          error={sq.error ? `Rincian pembayaran gagal dimuat. ${summary ? 'Ringkasan sebelumnya masih ditampilkan. ' : ''}${sq.error}` : null}
          onRetry={() => void sq.refetch()}
          empty={summary ? <p className="px-4 py-6 text-sm text-ink-500">Belum ada pembayaran pada rentang ini</p> : undefined}
        />
      </div>
      <div className="trx-table">
        <DataTable
          title="Pratinjau transaksi" caption="Pratinjau transaksi"
          titleDescription={lq.data && <><span>{total} transaksi</span> · Berdasarkan tanggal penjualan</>}
          columns={previewColumns(outletName, paymentMethods, expanded)}
          rows={orders} rowKey={o => o.id} rowHeight={64}
          loading={lq.loading && !lq.data}
          error={lq.error ? `Gagal memuat data transaksi. ${lq.data ? 'Data sebelumnya masih ditampilkan. ' : ''}${lq.error}` : null}
          onRetry={() => void lq.refetch()}
          empty={<EmptyState icon={<ShoppingBag />} title="Tidak ada transaksi yang sesuai dengan filter" />}
          expandedKey={expanded} selectedKey={expanded}
          onRowClick={o => setExpanded(expanded === o.id ? null : o.id)}
          renderExpanded={order => renderPreview(order, paymentMethods)}
          footer={total > 0 ? (
            <Pagination page={page} totalPages={totalPages} total={total}
              onChange={hal => setPaging({ hal })} pageSize={pageSize}
              onPageSizeChange={per => setPaging({ per, hal: 1 })} />
          ) : undefined}
        />
      </div>
    </>
  )
}
