import type { AppSettings, Shift } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { methodLabel } from '../../lib/splitPayment'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { CASH_REFUNDS_PAID_HEADER, cashRefundsPaidCell } from '../refundDisplay'
import { ShiftCorrectionsList } from './ShiftCorrectionsList'
import { isSnapshotPending, NEGATIVE_STARTING_CASH_HINT, SNAPSHOT_PENDING_HINT, SNAPSHOT_PENDING_LABEL, startingCashBadge } from './shiftFlags'
import { correctedCell, isCorrected, REFUND_SHIFT_LABEL, shiftReconciliation, whenShort } from './shiftReport'

const money = (n: number) => BRAND.currency.format(n)
interface Props {
  shift: Shift
  outlet: string
  methods?: AppSettings['paymentMethods']
  canViewOrders: boolean
  onClose: () => void
}

export function ShiftDetailPanel({ shift: s, outlet, methods, canViewOrders, onClose }: Props) {
  const open = isSnapshotPending(s)
  const corrected = isCorrected(s)
  const totals = shiftReconciliation(s)
  const orders = corrected && s.correctedTotalOrders != null && s.correctedTotalOrders !== s.totalOrders
    ? `${s.totalOrders} → ${s.correctedTotalOrders}` : s.totalOrders
  const payments = [
    ['Tunai', s.cashSales, s.correctedCashSales],
    ['QRIS', s.qrisSales, s.correctedQrisSales],
    ['Transfer', s.transferSales, s.correctedTransferSales],
    ['Kartu', s.cardSales, s.correctedCardSales],
  ] as const
  return (
    <SlideOver open docked title="Detail shift" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        <section>
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">{s.cashierName}</h3>
            <Badge tone={open ? 'success' : 'neutral'}>{open ? 'Buka' : 'Ditutup'}</Badge>
          </div>
          <p className="mt-1 text-ink-500">{outlet}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div><dt>Dibuka</dt><dd>{whenShort(s.openedAt)}</dd></div>
            <div><dt>Ditutup</dt><dd>{open ? 'Belum ditutup' : whenShort(s.closedAt)}</dd></div>
            <div><dt>Kas awal</dt><dd>{money(s.startingCash)}</dd></div>
            <div><dt>Kas akhir</dt><dd>{open ? SNAPSHOT_PENDING_LABEL : s.closingCash == null ? '—' : money(s.closingCash)}</dd></div>
          </dl>
          {startingCashBadge(s) && <p className="mt-3 text-danger">{NEGATIVE_STARTING_CASH_HINT}</p>}
        </section>
        <section className="space-y-3 border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">Penjualan shift</h3>
          {open ? <p className="text-ink-700">{SNAPSHOT_PENDING_HINT}</p> : <>
            {corrected && <p className="text-xs text-ink-700">Saat ditutup → setelah koreksi</p>}
            <dl className="shift-figures space-y-2">
              <div><dt>Transaksi</dt><dd>{orders}</dd></div>
              {payments.map(([label, initial, final]) => (
                <div key={label}><dt>{label}</dt><dd>{correctedCell(initial, corrected ? final : undefined)}</dd></div>
              ))}
              <div><dt>{REFUND_SHIFT_LABEL}</dt><dd>{money(s.totalRefunds || 0)}</dd></div>
              <div className="border-t border-paper-2 pt-3"><dt>Total penjualan</dt><dd>{correctedCell(s.totalSales, corrected ? s.correctedTotalSales : undefined)}</dd></div>
            </dl>
          </>}
        </section>
        <section className="space-y-3 border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">{open ? 'Refund dari shift lain' : 'Rekonsiliasi saat tutup'}</h3>
          <dl className="shift-figures space-y-2">
            <div><dt>{CASH_REFUNDS_PAID_HEADER}</dt><dd>{cashRefundsPaidCell(s, money)}</dd></div>
            {totals && <>
              <div><dt>Refund shift lain · semua metode</dt><dd>{money(totals.paid)}</dd></div>
              <div><dt>Tercatat di sistem</dt><dd>{money(totals.recorded)}</dd></div>
              <div><dt>Terhitung oleh kasir</dt><dd>{money(totals.counted)}</dd></div>
              <div><dt>Selisih total</dt><dd className={totals.difference < 0 ? 'text-danger' : totals.difference > 0 ? 'text-warn-strong' : ''}>
                {totals.difference > 0 && '+'}{money(totals.difference)}
              </dd></div>
            </>}
          </dl>
          {totals ? (
            <details className="text-[13px] text-ink-700">
              <summary className="cursor-pointer text-brand-strong font-medium py-1">Rincian hitungan kasir</summary>
              <dl className="shift-figures space-y-1 my-2">
                {Object.entries(s.countedByMethod ?? {}).map(([id, amount]) => (
                  <div key={id}><dt>{methodLabel(id, methods)}</dt><dd>{money(amount)}</dd></div>
                ))}
              </dl>
              <p>Nilai sistem memakai penjualan saat tutup dikurangi refund yang dibayar untuk penjualan shift lain. Selisih total menjumlahkan semua metode.</p>
            </details>
          ) : <p className="text-xs text-ink-500">{open ? 'Refund tunai yang dibayar untuk penjualan dari shift lain.' : 'Data untuk menghitung selisih total tidak lengkap.'}</p>}
        </section>
        {corrected && s.corrections && <ShiftCorrectionsList corrections={s.corrections} methods={methods} canViewOrders={canViewOrders} />}
      </div>
    </SlideOver>
  )
}
