import type { AppSettings, VoidReportRow } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { voidReasonLabel } from '../../lib/labels/void'
import { methodLabel } from '../../lib/splitPayment'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { reportRangeLabel } from './chooserGroups'
import { formatVoidTime, replacementVoided, voidStateLabel } from './voidReport'

type Methods = AppSettings['paymentMethods']
const money = (n: number) => BRAND.currency.format(n)

export function VoidStatus({ row }: { row: VoidReportRow }) {
  const cancelled = replacementVoided(row)
  const label = cancelled ? 'Pengganti dibatalkan' : voidStateLabel(row)
  const tone = cancelled ? 'danger' : row.state === 'replaced' ? 'success'
    : row.state === 'awaiting_replacement' ? 'warning' : 'neutral'
  return <Badge tone={tone} className="inline-block">{label[0].toUpperCase() + label.slice(1)}</Badge>
}

function PaymentLines({ lines, methods }: { lines?: VoidReportRow['originalTenders']; methods?: Methods }) {
  if (!lines?.length) return <p className="text-xs text-ink-500">Rincian pembayaran tidak tersedia.</p>
  return (
    <ul className="space-y-1.5 text-ink-700">
      {lines.map((line, i) => (
        <li className="flex justify-between" key={i}>
          <span>{methodLabel(line.method, methods)}</span>
          <span>{money(line.amount)}</span>
        </li>
      ))}
    </ul>
  )
}

interface Props {
  row: VoidReportRow
  methods?: Methods
  onClose: () => void
}

export function VoidDetailPanel({ row: r, methods, onClose }: Props) {
  const legacy = r.kind === 'legacy_import'
  const cancelled = replacementVoided(r)
  return (
    <SlideOver open docked title="Detail pembatalan" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        <section className="border-b border-paper-2 pb-5">
          <div className="flex flex-wrap items-center justify-between">
            <h3 className="text-lg font-semibold">{r.orderNumber}</h3>
            <VoidStatus row={r} />
          </div>
          <p className="mt-1 text-ink-500">{r.outletName}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div><dt>Hari bisnis penjualan</dt><dd>{reportRangeLabel(r.businessDate, r.businessDate)}</dd></div>
            <div><dt>Kasir penjual</dt><dd>{r.soldByName || '—'}</dd></div>
            {!legacy && <>
              <div><dt>Waktu pembatalan</dt><dd>{formatVoidTime(r.voidedAt)}</dd>
                {r.afterClose && <dd className="mt-1 text-xs text-warn-strong">Setelah shift ditutup</dd>}
              </div>
              <div><dt>Dibatalkan oleh</dt><dd>{r.voidedByName || '—'}</dd></div>
              <div><dt>Sumber</dt><dd>{r.source === 'pos' ? 'POS' : r.source === 'backoffice' ? 'Backoffice' : '—'}</dd>
                {r.deviceId && <dd className="mt-1 text-xs text-ink-500">{r.deviceId}</dd>}
              </div>
              <div><dt>Alasan</dt><dd>{r.reasonCode ? voidReasonLabel(r.reasonCode) : '—'}</dd></div>
              {r.note && <div className="col-span-2"><dt>Catatan</dt><dd className="whitespace-pre-wrap">{r.note}</dd></div>}
              {r.countedLines > 0 && <div className="col-span-2"><dt>Stok opname</dt><dd>{r.countedLines} baris barang sudah dihitung.</dd></div>}
            </>}
          </dl>
        </section>
        <section className="space-y-3">
          <div className="flex justify-between text-base font-semibold">
            <h3>Transaksi asli</h3><span>{money(r.originalTotal)}</span>
          </div>
          <PaymentLines lines={r.originalTenders} methods={methods} />
        </section>
        <section className="space-y-3 border-t border-paper-2 pt-5">
          {legacy ? (
            <p className="text-ink-700">Transaksi impor lama ini tampil dalam daftar dan CSV, tetapi tidak masuk ringkasan pembatalan.</p>
          ) : r.replacementOrderNumber ? (
            <>
              <div className="flex justify-between text-base font-semibold">
                <h3>Transaksi pengganti</h3>
                <span>{r.replacementTotal != null ? money(r.replacementTotal) : '—'}</span>
              </div>
              <p className="font-medium">{r.replacementOrderNumber}</p>
              <PaymentLines lines={r.replacementTenders} methods={methods} />
              {r.correctionAmount != null && (
                <p className="flex justify-between border-t border-paper-2 pt-3">
                  <span>Penyesuaian koreksi</span>
                  <span className="font-semibold">{r.correctionAmount > 0 && '+'}{money(r.correctionAmount)}</span>
                </p>
              )}
              {cancelled && <p className="text-danger">Struk pengganti juga dibatalkan. Nilai pengganti dan koreksinya tidak masuk ringkasan.</p>}
            </>
          ) : (
            <p className="text-ink-700">{r.state === 'awaiting_replacement'
              ? 'Struk pengganti belum dibuat di POS.' : 'Transaksi ini dibatalkan tanpa pengganti.'}</p>
          )}
        </section>
      </div>
    </SlideOver>
  )
}
