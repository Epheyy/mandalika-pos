import { useState } from 'react'
import { MessageStrip } from '../../ui/MessageStrip'
import { Check } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import type { OversellRecord } from '@mandalika/api'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { StatusBadge } from '../../ui/StatusBadge'
import { channelLabel, kindLabel, lineLabel, orderStatusLabel, syncLagLabel } from './oversellLabels'

const when = (iso: string) => format(parseISO(iso), 'dd MMM yyyy HH:mm', { locale: idLocale })

function Incident({ row, sameOrder }: { row: OversellRecord; sameOrder: readonly OversellRecord[] }) {
  const shortage = row.kind === 'shortage'
  return <>
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{lineLabel(row)}</h3>
        {row.acknowledgedAt ? <StatusBadge tone="ok" label="Sudah dicek" /> : <StatusBadge tone="warn" label="Belum dicek" />}
      </div>
      <p className="mt-1 text-ink-700">{row.orderNumber} · {row.outletName}</p>
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div><dt>Jenis</dt><dd>{kindLabel(row.kind)}</dd></div>
        <div><dt>SKU</dt><dd>{row.sku || '—'}</dd></div>
        <div><dt>Kasir</dt><dd>{row.cashierName}</dd></div>
        <div><dt>Status transaksi</dt><dd>{orderStatusLabel(row.orderStatus)}</dd></div>
      </dl>
    </section>
    <section aria-label="Saldo dan sinkronisasi" className="border-t border-paper-2 pt-4">
      <h3 className="text-base font-semibold">Saldo dan sinkronisasi</h3>
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div><dt>Jumlah item</dt><dd>{row.quantity} unit</dd></div>
        <div><dt>Kekurangan saat dijual</dt><dd className={shortage ? 'text-danger' : ''}>{shortage ? row.shortfall + ' unit' : '—'}</dd></div>
        <div><dt>Stok sebelum → sesudah</dt><dd>{row.stockBefore ?? '—'} → {row.stockAfter ?? '—'}</dd></div>
        <div><dt>Stok saat ini</dt><dd>{row.currentStock ?? '—'}</dd></div>
        <div><dt>Waktu jual</dt><dd>{when(row.soldAt)}</dd></div>
        <div><dt>Tercatat di server</dt><dd>{when(row.recordedAt)}</dd></div>
        <div><dt>Jalur</dt><dd>{channelLabel(row.channel)}</dd></div>
        <div><dt>Jeda sinkron</dt><dd>{syncLagLabel(row.soldAt, row.recordedAt)}</dd></div>
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-700">
        {!shortage ? 'Varian tidak ditemukan. Jumlah item ini tidak masuk dalam total kekurangan.'
          : 'Saldo mengikuti stok di server saat transaksi dicatat. Selama tablet offline, penjualan lain bisa mengubah saldo.'}
      </p>
      <details className="mt-3 text-[13px]">
        <summary className="cursor-pointer text-brand-strong max-lg:py-3">ID shift dan perangkat</summary>
        <dl className="mt-2 space-y-2">
          <div><dt>Shift</dt><dd>{row.shiftId ?? '—'}</dd></div>
          <div><dt>Perangkat</dt><dd>{row.deviceId ?? '—'}</dd></div>
        </dl>
      </details>
    </section>
    {sameOrder.length > 0 && <section className="border-t border-paper-2 pt-4">
      <h3 className="font-semibold">Item lain di struk ini pada halaman yang sama</h3>
      <ul>{sameOrder.map(r => <li className="mt-2 flex justify-between" key={r.id}>
        <span>{lineLabel(r)}</span><span>{r.kind === 'shortage' ? 'Kurang ' + r.shortfall + ' unit' : kindLabel(r.kind)}</span>
      </li>)}</ul>
    </section>}
  </>
}

interface Props {
  rows: readonly OversellRecord[]
  sameOrder?: readonly OversellRecord[]
  /** The list no longer has this row (a reload moved it off the page): it shows its last known state. */
  stale?: boolean
  onClose: () => void
  canAcknowledge: boolean
  onAcknowledge: (ids: string[], note: string) => Promise<void>
}

/** Single and multi-row reviews share the same note, error and discard handling. */
export function OversellDetail({ rows, sameOrder = [], stale = false, onClose, canAcknowledge, onAcknowledge }: Props) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const row = rows[0]
  const bulk = rows.length > 1
  const editable = canAcknowledge && rows.every(r => !r.acknowledgedAt)
  const mark = async () => {
    if (!editable || busy) return
    setError('')
    setBusy(true)
    try {
      await onAcknowledge(rows.map(r => r.id), note.trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menandai sudah dicek')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SlideOver open docked title={bulk ? 'Periksa ' + rows.length + ' baris' : 'Detail stok minus'}
      onClose={() => { if (!busy) onClose() }} dirty={!busy && editable && note !== ''}
      footer={<div className="space-y-3">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end">
          {editable ? <Button loading={busy} icon={<Check size={16} />} onClick={() => void mark()}>Tandai sudah dicek</Button>
            : <Button onClick={onClose}>Tutup rincian</Button>}
        </div>
      </div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        {stale && <MessageStrip tone="warning">
          Baris ini tidak ada di halaman yang dimuat sekarang. Status pemeriksaan yang tampil adalah yang terakhir diketahui.
        </MessageStrip>}
        {bulk ? (
          <ul className="max-h-[42vh] divide-y divide-paper-2 overflow-auto">
            {rows.map(r => <li key={r.id} className="py-3">
              <div className="flex flex-wrap justify-between gap-2 font-medium">
                <span>{lineLabel(r)}</span><span>{r.kind === 'shortage' ? 'Kurang ' + r.shortfall + ' unit' : kindLabel(r.kind)}</span>
              </div>
              <p className="mt-1 text-[13px] text-ink-700">{r.orderNumber} · {r.outletName}</p>
            </li>)}
          </ul>
        ) : <Incident row={row} sameOrder={sameOrder} />}
        {(row.acknowledgedAt || editable) && <section aria-label="Pemeriksaan" className="space-y-3 border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">Pemeriksaan</h3>
          {row.acknowledgedAt ? <>
            <p>Dicek oleh <strong>{row.acknowledgedByName || '—'}</strong> · {when(row.acknowledgedAt)}</p>
            {row.acknowledgeNote && <p className="whitespace-pre-wrap">{row.acknowledgeNote}</p>}
          </> : <>
            <Input label="Catatan (opsional)" value={note} maxLength={500} disabled={busy}
              onChange={e => setNote(e.target.value)} placeholder="Hasil pemeriksaan stok fisik" />
            <p className="text-[13px] text-ink-700">
              {bulk && 'Catatan berlaku untuk semua baris yang dipilih. '}Menandai sudah dicek tidak mengubah saldo stok.
            </p>
          </>}
        </section>}
      </div>
    </SlideOver>
  )
}
