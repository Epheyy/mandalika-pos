import type { AppSettings, RefundReportRow } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { methodLabel } from '../../lib/splitPayment'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { reportRangeLabel } from './chooserGroups'
import { flagLabel, flagTone, formatRefundTime, saleOutletLabel, scopeLabel, totalQuantity } from './refundReport'

const money = (value: number) => BRAND.currency.format(value)

interface Props {
  row: RefundReportRow
  methods?: AppSettings['paymentMethods']
  onClose: () => void
}

export function RefundDetailPanel({ row: r, methods, onClose }: Props) {
  const saleOutlet = saleOutletLabel(r)
  const businessDay = r.refundBusinessDate
  const warning = flagLabel(r.amountWarning)
  const comparison = r.amountWarning === 'over_total' && r.claimedAmount != null && r.claimedAmount > r.amount
    ? `Klaim tablet melebihi nominal tercatat sebesar ${money(r.claimedAmount - r.amount)}.`
    : r.amountWarning === 'amount_mismatch' && r.amount !== r.computedAmount
      ? `Selisih dengan perhitungan sistem sebesar ${money(Math.abs(r.amount - r.computedAmount))}.`
      : null
  return (
    <SlideOver open docked title="Detail refund" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere">
        <section className="border-b border-paper-2 pb-5">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">{r.orderNumber}</h3>
            <Badge className="shrink-0">{scopeLabel(r.scope)}</Badge>
          </div>
          <p className="mt-1 text-ink-500">Refund ke-{r.seq} · {formatRefundTime(r.refundedAt)}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div><dt>Outlet refund</dt><dd>{r.outletName}</dd></div>
            <div><dt>Outlet penjualan</dt><dd>{saleOutlet || (r.saleOutletId && r.saleOutletId !== r.outletId ? '—' : r.outletName)}</dd></div>
            <div><dt>Diproses oleh</dt><dd>{r.refundedByName || '—'}</dd></div>
            <div><dt>Kasir penjualan</dt><dd>{r.cashierName || '—'}</dd></div>
            <div><dt>Metode refund</dt><dd>{methodLabel(r.paymentMethod, methods)}</dd></div>
            {businessDay && <div><dt>Hari bisnis refund</dt><dd>{reportRangeLabel(businessDay, businessDay)}</dd></div>}
            <div className="col-span-2"><dt>Alasan refund</dt><dd>{r.reason || '—'}</dd></div>
          </dl>
        </section>
        <section>
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-base">Nominal refund</h3>
            {warning && <Badge tone={flagTone(r.amountWarning)}>{warning}</Badge>}
          </div>
          <dl className="mt-3 space-y-2 tabular-nums">
            {r.claimedAmount != null && <div className="flex justify-between"><dt>Diklaim tablet</dt><dd>{money(r.claimedAmount)}</dd></div>}
            <div className="flex justify-between"><dt>Perhitungan sistem</dt><dd>{money(r.computedAmount)}</dd></div>
            <div className="flex justify-between border-t border-paper-2 pt-3 text-base">
              <dt>Refund tercatat</dt><dd className="refund-record">{money(r.amount)}</dd>
            </div>
          </dl>
          {warning && <p className="mt-3 text-[13px] text-ink-700">
            {comparison && <span className="block font-medium">{comparison}</span>}
            Total laporan menggunakan nominal refund tercatat.
          </p>}
        </section>
        <section className="border-t border-paper-2 pt-5">
          <h3 className="font-semibold text-base">Barang yang dikembalikan{r.items.length > 0 && ` (${totalQuantity(r.items)})`}</h3>
          {r.items.length === 0 && <p className="mt-2 text-ink-500">Rincian barang tidak tersedia untuk refund ini.</p>}
          <ul className="divide-y divide-paper-2">
            {r.items.map(item => (
              <li key={item.orderItemId} className="flex justify-between py-3">
                <span>{item.productName}
                  <span className="block mt-1 text-xs text-ink-500">{item.variantSize && item.variantSize + ' · '}{item.quantity} item</span>
                </span>
                <span className="font-semibold tabular-nums">{money(item.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SlideOver>
  )
}
