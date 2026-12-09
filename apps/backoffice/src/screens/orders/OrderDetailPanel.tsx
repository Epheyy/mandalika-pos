import type { AppSettings, Order } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { format, parseISO } from 'date-fns'
import { id } from 'date-fns/locale'
import { ChevronUp } from 'lucide-react'
import { BRAND } from '../../lib/brand'
import { isSplitOrder, paymentLineRows } from '../../lib/splitPayment'
import { Button } from '../../ui/Button'
import { refundedByLine } from '../refundDisplay'
import { receiptTotalLine } from '../quoteDisplay'
import { OrderRefundSection } from './OrderRefundSection'
import { AdminRefundForm } from './AdminRefundForm'
import { OrderReplacementInfo, OrderVoidInfo } from './OrderVoidInfo'
import { VoidOrderForm } from './VoidOrderForm'

type Methods = AppSettings['paymentMethods'] | undefined

/** Payment lines of an order: one row per line with its reference and change; shown for split orders only. */
function PaymentLines({ order, methods }: { order: Order; methods: Methods }) {
  const rows = paymentLineRows(order, methods)
  // One line of a single-method order says nothing the total and "Kembalian" do not.
  if (rows.length === 0 || (rows.length === 1 && !isSplitOrder(order))) return null
  return (
    <div className="pt-1" data-testid="payment-lines">
      <p className="text-xs font-black text-ink-500 uppercase tracking-widest mb-1">Pembayaran</p>
      {rows.map((r) => (
        <div key={r.key} className="flex justify-between text-sm text-gray-600">
          <span>
            {r.label}
            {r.reference && <span className="text-ink-500"> · ref {r.reference}</span>}
            {r.change > 0 && <span className="text-ok"> · kembalian {BRAND.currency.format(r.change)}</span>}
          </span>
          <span className="font-bold text-gray-900">{BRAND.currency.format(r.amount)}</span>
        </div>
      ))}
    </div>
  )
}

interface Props {
  order: Order
  methods: Methods
  canRefund: boolean
  canVoid: boolean
  /** Reload the order and the list after a refund / void. */
  onDone: () => Promise<void>
  /** Collapse the receipt (the caller returns focus to its row). */
  onClose: () => void
}

/** The receipt detail under an expanded Transaksi row: items, totals, notes, refund/void history and the refund / void forms. */
export function OrderDetailPanel({ order: o, methods, canRefund, canVoid, onDone, onClose }: Props) {
  return (
    <div className="px-5 pb-5 bg-gray-50 border-t border-gray-100" data-testid="order-detail">
      <div className="pt-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-black text-ink-900">Rincian {o.orderNumber}</h4>
          <Button variant="ghost" size="sm" onClick={onClose} icon={<ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />}>
            Tutup rincian
          </Button>
        </div>
        <div>
          <p className="text-xs font-black text-ink-500 uppercase tracking-widest mb-2">Item</p>
          <div className="space-y-1.5">
            {o.items.map((it, i) => (
              <div key={`${i}|${it.productId}|${it.variantSize}`} className="flex justify-between text-sm">
                <span className="text-gray-600">{it.productName}{variantLabel(it.variantSize) ? ` ${variantLabel(it.variantSize)}` : ''} ×{it.quantity}</span>
                <span className="font-bold text-gray-900">{BRAND.currency.format(it.subtotal)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="border-t border-gray-200 pt-3 space-y-1">
          <div className="flex justify-between text-sm text-ink-700"><span>Subtotal</span><span>{BRAND.currency.format(o.subtotal)}</span></div>
          {o.discountAmount > 0 && (
            o.discountBreakdown && o.discountBreakdown.length > 0 ? (
              o.discountBreakdown.map((d) => (
                <div key={`${d.label}|${d.kind ?? ''}`} className="flex justify-between text-sm text-ok">
                  <span>Diskon · {d.label}{d.kind === 'percentage' && d.value ? ` (${d.value}%)` : ''}</span>
                  <span>-{BRAND.currency.format(d.amount)}</span>
                </div>
              ))
            ) : (
              <div className="flex justify-between text-sm text-ok">
                <span>Diskon{o.discountLabel ? ` · ${o.discountLabel}` : o.discountCode ? ` · ${o.discountCode}` : ''}</span>
                <span>-{BRAND.currency.format(o.discountAmount)}</span>
              </div>
            )
          )}
          {(o.pointsRedemptionAmount ?? 0) > 0 && (
            <div className="flex justify-between text-sm text-ok" data-testid="order-points-redemption">
              <span>Tukar poin{(o.pointsRedeemed ?? 0) > 0 ? ` (${o.pointsRedeemed})` : ''}</span>
              <span>-{BRAND.currency.format(o.pointsRedemptionAmount ?? 0)}</span>
            </div>
          )}
          <div className="flex justify-between text-sm text-ink-700"><span>Pajak</span><span>{BRAND.currency.format(o.taxAmount)}</span></div>
          <div className="flex justify-between font-black text-gray-900"><span>Total</span><span>{BRAND.currency.format(o.total)}</span></div>
          {receiptTotalLine(o, BRAND.currency.format) && (
            <div className="flex justify-between text-sm text-warn-strong"><span>Total di struk</span><span>{receiptTotalLine(o, BRAND.currency.format)}</span></div>
          )}
          <PaymentLines order={o} methods={methods} />
          {o.change > 0 && (
            <div className="flex justify-between text-sm text-ok font-bold"><span>Kembalian</span><span>{BRAND.currency.format(o.change)}</span></div>
          )}
        </div>
        {o.notes && (
          <div className="bg-warn-bg rounded-xl p-3">
            <p className="text-xs font-black text-warn-strong mb-1">Catatan</p>
            <p className="text-sm text-warn-strong">{o.notes}</p>
          </div>
        )}
        {(o.refunds ?? []).length === 0 && o.status === 'refunded' && o.refundReason && (
          <div className="bg-danger-bg rounded-xl p-3">
            <p className="text-xs font-black text-danger mb-1">Alasan Refund</p>
            <p className="text-sm text-danger">{o.refundReason}</p>
            {o.refundedAt && (
              <p className="text-xs text-danger mt-1">
                {format(parseISO(o.refundedAt), 'dd MMM yyyy HH:mm', { locale: id })}
                {refundedByLine(o) ? ` · ${refundedByLine(o)}` : ''}
              </p>
            )}
            {!o.refundedAt && refundedByLine(o) && (
              <p className="text-xs text-danger mt-1">{refundedByLine(o)}</p>
            )}
          </div>
        )}
        <OrderRefundSection order={o} methods={methods} />
        {canRefund && <AdminRefundForm order={o} methods={methods} onDone={onDone} />}
        <OrderReplacementInfo order={o} />
        <OrderVoidInfo order={o} canVoid={canVoid} onDone={onDone} />
        {canVoid && o.status === 'completed' && <VoidOrderForm order={o} methods={methods} onDone={onDone} />}
      </div>
    </div>
  )
}
