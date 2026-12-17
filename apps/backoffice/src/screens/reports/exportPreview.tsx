import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Order } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { orderStatusLabel, orderStatusTone } from '../../lib/orderStatus'
import { methodLabel, paymentLineRows, isSplitOrder } from '../../lib/splitPayment'
import { Badge } from '../../ui/Badge'
import type { Column } from '../../ui/DataTable'
import { orderTimeLabels, pointsRedemptionCell } from '../orderTimes'
import { refundCsvFields } from './exportSummary'

type Methods = Parameters<typeof methodLabel>[1]
const money = BRAND.currency.format

export function previewColumns(outletName: (id: string) => string, methods: Methods, expanded: string | null): Column<Order>[] {
  return [
    {
      id: 'order', header: 'No. struk', cell: o => {
        const time = orderTimeLabels(o)
        return (
          <span className="block py-2">
            <span className="block font-semibold text-brand-strong">{o.orderNumber}</span>
            <span className="block text-xs mt-1 text-ink-500">{time.main}</span>
            {time.received && <span className="block text-xs text-ink-500">{time.received}</span>}
            <span className="trx-compact mt-1 text-xs">{o.cashierName} · {outletName(o.outletId)}</span>
          </span>
        )
      },
    },
    { id: 'outlet', header: 'Outlet', cell: o => outletName(o.outletId) },
    { id: 'customer', header: 'Pelanggan', cell: o => o.customerName || '—' },
    { id: 'cashier', header: 'Kasir', cell: o => o.cashierName },
    { id: 'method', header: 'Pembayaran', cell: o => methodLabel(o.paymentMethod, methods) },
    {
      id: 'status', header: 'Status',
      cell: o => <Badge className="inline-block" tone={orderStatusTone(o.status)}>{orderStatusLabel(o.status)}</Badge>,
    },
    {
      id: 'total', header: 'Total struk', align: 'right',
      cell: o => <div className="flex items-center justify-end gap-2">
        <span className="font-semibold">{money(o.total)}</span>
        {expanded === o.id ? <ChevronUp aria-hidden size={16} /> : <ChevronDown aria-hidden size={16} />}
      </div>,
    },
  ]
}

/** Read-only preview of the exported values, including the original total before refunds. */
export function renderPreview(order: Order, methods: Methods) {
  const points = pointsRedemptionCell(order)
  const refund = refundCsvFields(order)
  return (
    <div className="grid gap-4 bg-paper-1 p-4 md:grid-cols-2 md:gap-8">
      <div className="space-y-2">
        <h3 className="font-semibold">Produk</h3>
        {order.items.map((it, i) => (
          <div key={it.id ?? i} className="flex justify-between gap-3">
            <span>{it.productName} {it.variantSize} × {it.quantity}</span>
            <span className="tabular-nums">{money(it.subtotal)}</span>
          </div>
        ))}
        <dl className="space-y-2 tabular-nums">
          {order.discountAmount > 0 && <div className="flex justify-between gap-3"><dt>Diskon</dt><dd>{money(-order.discountAmount)}</dd></div>}
          {points !== 0 && <div className="flex justify-between gap-3"><dt>Tukar poin</dt><dd>{points === '' ? '—' : money(-points)}</dd></div>}
          {order.taxAmount > 0 && <div className="flex justify-between gap-3"><dt>Pajak</dt><dd>{money(order.taxAmount)}</dd></div>}
          {!!order.surchargeAmount && <div className="flex justify-between gap-3"><dt>Biaya tambahan</dt><dd>{money(order.surchargeAmount)}</dd></div>}
        </dl>
      </div>
      <dl className="space-y-2 tabular-nums">
        <div className="flex justify-between gap-3"><dt>Pelanggan</dt><dd className="text-right">{order.customerName || '—'}</dd></div>
        {isSplitOrder(order) && order.tenders?.length ? paymentLineRows(order, methods).map(line => (
          <div key={line.key} className="flex justify-between gap-3"><dt>{line.label}</dt><dd>{money(line.amount)}</dd></div>
        )) : <div className="flex justify-between gap-3"><dt>Pembayaran</dt><dd>{methodLabel(order.paymentMethod, methods)}</dd></div>}
        <div className="flex justify-between gap-3"><dt>Total struk</dt><dd className="font-semibold">{money(order.total)}</dd></div>
        {refund.amount !== '' && <div className="flex justify-between gap-3"><dt>Jumlah refund</dt><dd>{money(refund.amount)}</dd></div>}
      </dl>
    </div>
  )
}
