import type { AppSettings, Order } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { format, parseISO } from 'date-fns'
import { id } from 'date-fns/locale'
import { useLayoutEffect, useRef, useState } from 'react'
import { Ban, RotateCcw } from 'lucide-react'
import { SlideOver } from '../../ui/SlideOver'
import { Badge } from '../../ui/Badge'
import { orderStatusLabel, orderStatusTone } from '../../lib/orderStatus'
import { orderTimeLabels } from '../orderTimes'
import { canPartialRefundStatus } from './refundSelection'
import { BRAND } from '../../lib/brand'
import { isSplitOrder, orderMethodText, paymentLineRows } from '../../lib/splitPayment'
import { Button } from '../../ui/Button'
import { MessageStrip } from '../../ui/MessageStrip'
import { refundedByLine } from '../refundDisplay'
import { receiptTotalLine } from '../quoteDisplay'
import { OrderRefundSection } from './OrderRefundSection'
import { AdminRefundForm } from './AdminRefundForm'
import { OrderReplacementInfo, OrderVoidInfo } from './OrderVoidInfo'
import { VoidOrderForm } from './VoidOrderForm'
import { useFreshOrder } from './useFreshOrder'

type Methods = AppSettings['paymentMethods'] | undefined

/** Payment lines of an order: one row per line with its reference and change; shown for split orders only. */
function PaymentLines({ order, methods }: { order: Order; methods: Methods }) {
  const rows = paymentLineRows(order, methods)
  // One line of a single-method order says nothing the total and "Kembalian" do not.
  if (rows.length === 0 || (rows.length === 1 && !isSplitOrder(order))) return null
  return (
    <div className="pt-1" data-testid="payment-lines">
      <p className="text-sm font-semibold text-ink-900 mb-2">Pembayaran</p>
      {rows.map((r) => (
        <div key={r.key} className="flex justify-between text-sm text-ink-700">
          <span>
            {r.label}
            {r.reference && <span className="text-ink-500"> · ref {r.reference}</span>}
            {r.change > 0 && <span className="text-ok"> · kembalian {BRAND.currency.format(r.change)}</span>}
          </span>
          <span className="font-semibold text-ink-900">{BRAND.currency.format(r.amount)}</span>
        </div>
      ))}
    </div>
  )
}

interface Props {
  order: Order
  methods: Methods
  outletName?: string | null
  canRefund: boolean
  canVoid: boolean
  /** The list no longer has this order (a reload moved it off the page): `order` is the last known copy. */
  stale?: boolean
  /** Reload the order and the list after a refund / void; `completed` when it succeeded. */
  onDone: (result?: { completed: boolean }) => Promise<void>
  /** Return to the filtered list. */
  onClose: () => void
}

/** The selected order is the current server row, including changes from polling and refund/void refreshes. */
export function OrderDetailPanel({ order: row, outletName, methods, canRefund, canVoid, stale = false, onDone, onClose }: Props) {
  const fresh = useFreshOrder(row, stale)
  const o = fresh.order
  // After a refund or void the order is loaded again, so its final state shows even when the list no longer has the row.
  const done = async (result?: { completed: boolean }) => {
    await Promise.all([onDone(result), result?.completed ? fresh.guard.refresh() : Promise.resolve(null)])
  }
  const [action, setAction] = useState<'receipt' | 'refund' | 'void'>('receipt')
  const heading = useRef<HTMLHeadingElement>(null)
  const time = orderTimeLabels(o)
  const legacy = o.items.some(item => item.lineNo == null)
  const previousRefund = !!o.refunds?.length || o.status === 'partially_refunded'
  const refundable = canRefund && canPartialRefundStatus(o.status) && !(legacy && previousRefund)
  const voidable = canVoid && o.status === 'completed'
  // A refund or void is never started or sent from a copy the list no longer confirms: the order is loaded again first.
  const canStart = !fresh.blocked
  const lost = (action === 'refund' && !refundable) || (action === 'void' && !voidable)
  const refunding = action === 'refund' && refundable
  const voiding = action === 'void' && voidable
  const back = () => setAction('receipt')
  const title = refunding ? 'Refund transaksi' : voiding ? 'Batalkan transaksi' : 'Detail transaksi'
  const previousTitle = useRef(title)
  // Footer actions disappear when a form opens. Keep focus inside the panel and show its new heading.
  useLayoutEffect(() => {
    if (previousTitle.current === title) return
    previousTitle.current = title
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
  }, [title])
  return (
    <SlideOver open docked title={title} onClose={onClose} dirty={refunding || voiding}
      footer={!refunding && !voiding && (
        <div className="trx-actions flex flex-wrap items-center justify-end gap-2">
          {voidable && canStart && <Button variant="ghost" className="mr-auto text-danger max-sm:w-full" icon={<Ban size={16} />}
            onClick={() => setAction('void')}>Batalkan Transaksi</Button>}
          <Button variant="secondary" className="max-sm:flex-1" onClick={onClose}>Tutup rincian</Button>
          {refundable && canStart && <Button variant="primary" className="max-sm:flex-1" icon={<RotateCcw size={16} />}
            onClick={() => setAction('refund')}>Proses Refund</Button>}
        </div>
      )}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere" data-testid="order-detail">
        {(stale || fresh.status === 'error') && (
          <MessageStrip tone="warning" id="order-stale">
            {stale && 'Transaksi ini tidak ada di halaman yang dimuat sekarang.'}
            {fresh.status === 'loading' ? ' Memuat data terbarunya…' : fresh.status === 'error' ? ' Data terbarunya gagal dimuat, jadi refund dan pembatalan ditahan.' : stale ? ' Data terbarunya sudah dimuat.' : ''}
            {fresh.status === 'error' && <> <Button variant="secondary" size="sm" onClick={() => void fresh.retry()}>Coba lagi</Button></>}
          </MessageStrip>
        )}
        {fresh.changed && !lost && (
          <MessageStrip tone="warning">Transaksi berubah sejak dibuka. Periksa jumlah yang tersedia sebelum melanjutkan.</MessageStrip>
        )}
        {lost && (
          <MessageStrip tone="error">
            Transaksi berubah dan tidak bisa lagi {action === 'refund' ? 'direfund' : 'dibatalkan'}.
          </MessageStrip>
        )}
        <div className="border-b border-paper-2 pb-5">
          <div className="flex items-start justify-between gap-2">
            <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold text-ink-900 focus:outline-none">{o.orderNumber}</h3>
            <Badge tone={orderStatusTone(o.status)}>{orderStatusLabel(o.status)}</Badge>
          </div>
          <p className="mt-1 text-ink-500">{time.main}{outletName && ' · ' + outletName}</p>
          {time.received && <p className="text-xs text-ink-500">{time.received}</p>}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <div><dt>Kasir</dt><dd>{o.cashierName}</dd></div>
            <div><dt>Pelanggan</dt><dd>{o.customerName || '—'}</dd></div>
            <div><dt>Pembayaran</dt><dd>{orderMethodText(o, methods)}</dd></div>
            <div><dt>Total struk</dt><dd>{BRAND.currency.format(o.total)}</dd></div>
          </dl>
        </div>
        {refunding ? (
          <AdminRefundForm order={o} methods={methods} guard={fresh.guard} onDone={done} onBack={back} />
        ) : voiding ? (
          <VoidOrderForm order={o} methods={methods} guard={fresh.guard} onDone={done} onBack={back} />
        ) : <>
          <section>
            <h3 className="mb-2 text-base font-semibold">Item transaksi ({o.items.reduce((n, item) => n + item.quantity, 0)})</h3>
            <div className="divide-y divide-paper-2">
              {o.items.map((it, i) => (
                <div key={`${i}|${it.productId}|${it.variantSize}`} className="flex justify-between gap-4 py-3">
                  <span className="text-ink-900">{it.productName}{variantLabel(it.variantSize) ? ` ${variantLabel(it.variantSize)}` : ''}
                    <span className="block mt-0.5 text-xs text-ink-500">{it.quantity}{Number.isFinite(it.price) && ` × ${BRAND.currency.format(it.price)}`}</span>
                  </span>
                  <span className="font-semibold text-ink-900">{BRAND.currency.format(it.subtotal)}</span>
                </div>
              ))}
            </div>
          </section>
          <div className="border-t border-paper-2 pt-4 space-y-2 tabular-nums">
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
            {!!o.surchargeAmount && <div className="flex justify-between text-ink-700"><span>Biaya tambahan</span><span>{BRAND.currency.format(o.surchargeAmount)}</span></div>}
            <div className="flex justify-between font-semibold text-base border-t border-paper-2 pt-3 text-ink-900"><span>Total</span><span>{BRAND.currency.format(o.total)}</span></div>
            {receiptTotalLine(o, BRAND.currency.format) && (
              <div className="flex justify-between text-sm text-warn-strong"><span>Total di struk</span><span>{receiptTotalLine(o, BRAND.currency.format)}</span></div>
            )}
            <PaymentLines order={o} methods={methods} />
            {o.change > 0 && (
              <div className="flex justify-between text-sm text-ok font-bold"><span>Kembalian</span><span>{BRAND.currency.format(o.change)}</span></div>
            )}
          </div>
          {o.notes && (
            <div className="bg-warn-bg rounded-md p-3">
              <p className="text-xs font-black text-warn-strong mb-1">Catatan</p>
              <p className="text-sm text-warn-strong">{o.notes}</p>
            </div>
          )}
          {(o.refunds ?? []).length === 0 && o.status === 'refunded' && o.refundReason && (
            <div className="bg-danger-bg rounded-md p-3">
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
          <OrderReplacementInfo order={o} />
          <OrderVoidInfo order={o} canVoid={canVoid && canStart} onDone={done} />
        </>}
      </div>
    </SlideOver>
  )
}
