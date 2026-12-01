import { useRef, useState } from 'react'
import type { AdjustmentRequest, ApprovalQueueItem, StockCount, StockIoDocument } from '@mandalika/api'
import { format, parseISO } from 'date-fns'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import {
  countDetailRows,
  newIdempotencyKey,
  reasonLabel,
  signed,
} from '../../lib/inventoryApproval'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { adjustmentStrip, type AdjustmentStrip } from './approvalStrip'
import { ApproveModal } from './ApproveModal'
import { approvalTypeLabel } from './approvalFilters'
import { StockIoDetailBody } from '../stockio/StockIoDetail'
import { outletOpts } from '../stockio/outletOpts'

interface ApprovalDetailProps {
  item: ApprovalQueueItem
  onClose: () => void
  /** Called after an approve or reject succeeded. */
  onDone: () => void | Promise<void>
}

const fmt = (iso?: string) => (iso ? format(parseISO(iso), 'dd MMM yyyy HH:mm') : '-')

function Row({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-ink-500">{k}</span>
      <span className="font-bold text-ink-900 text-right">{v}</span>
    </div>
  )
}

function Strip({ strip }: { strip: AdjustmentStrip }) {
  return (
    <dl className="grid grid-cols-3 gap-3" aria-label="Perbandingan stok">
      {strip.cells.map((c) => (
        <div key={c.title} className="rounded-xl border border-paper-2 bg-paper-0 p-3">
          <dt className="text-xs font-bold text-ink-700">{c.title}</dt>
          <dd className="mt-1 text-2xl font-black tabular-nums text-ink-900">{c.value}</dd>
          <dd className="mt-0.5 text-xs text-ink-700">{c.note}</dd>
        </div>
      ))}
    </dl>
  )
}

function AdjustmentBody({ r }: { r: AdjustmentRequest }) {
  const strip = adjustmentStrip(r)
  return (
    <div className="space-y-2">
      <Row k="Produk" v={`${r.productName ?? r.productId} · ${r.variantSize}`} />
      <Strip strip={strip} />
      <Row k="Alasan" v={reasonLabel(r.reasonCode)} />
      {r.reasonText && <Row k="Keterangan" v={r.reasonText} />}
      {strip.goesNegative && (
        <p role="alert" className="text-xs font-bold text-danger bg-danger-bg rounded-xl p-3">Stok akan menjadi minus: {strip.resultingQty}</p>
      )}
      {strip.drifted && (
        <p className="text-xs text-warn-strong bg-warn-bg rounded-xl p-3">
          Stok berubah sejak pengajuan. Yang diterapkan adalah selisih ({signed(strip.delta)}), bukan jumlah baru.
        </p>
      )}
      {(r.events ?? []).length > 0 && (
        <div className="pt-2 border-t border-paper-2">
          <p className="text-xs font-black text-ink-500 uppercase mb-1">Riwayat</p>
          {(r.events ?? []).map((e) => (
            <p key={e.id} className="text-xs text-ink-700">{fmt(e.at)} · {e.action} · {e.actorName ?? '-'}{e.note ? ` · ${e.note}` : ''}</p>
          ))}
        </div>
      )}
    </div>
  )
}

function CountBody({ c }: { c: StockCount }) {
  const lines = countDetailRows(c.items)
  return (
    <div className="space-y-2">
      <Row k="Alasan opname" v={reasonLabel(c.reasonCode)} />
      {c.reasonText && <Row k="Keterangan" v={c.reasonText} />}
      {c.rejectedNote && <p className="text-xs text-danger bg-danger-bg rounded-xl p-3">Ditolak sebelumnya: {c.rejectedNote}</p>}
      <div className="overflow-x-auto max-h-72 overflow-y-auto">
        <table className="w-full">
          <thead className="bg-paper-1 sticky top-0">
            <tr>{['Produk', 'Varian', 'Acuan', 'Aktual', 'Selisih', 'Alasan'].map((h) => (
              <th key={h} className="text-left px-3 py-1.5 text-xs font-black text-ink-700 uppercase">{h}</th>
            ))}</tr>
          </thead>
          <tbody className="divide-y divide-paper-2">
            {lines.map(({ item: i, diff, reference }) => (
              <tr key={`${i.productId}|${i.variantSize}`}>
                <td className="px-3 py-1.5 text-sm font-bold text-ink-900">{i.productName}</td>
                <td className="px-3 py-1.5 text-xs text-ink-700">{i.variantSize}</td>
                <td className="px-3 py-1.5 text-sm">{reference}</td>
                <td className="px-3 py-1.5 text-sm">{i.actualQty ?? '-'}</td>
                <td className="px-3 py-1.5 text-sm font-black">{signed(diff)}</td>
                <td className="px-3 py-1.5 text-xs text-ink-700">
                  {i.reasonCode ? reasonLabel(i.reasonCode) : '-'}{i.reasonText ? `: ${i.reasonText}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Detail + actions for one queue item (adjustment request, submitted stock count or Stok Masuk/Keluar document). */
export function ApprovalDetail({ item, onClose, onDone }: ApprovalDetailProps) {
  const { user } = useAuth()
  const isAdj = item.type === 'adjustment'
  const isIo = item.type === 'stock_io'
  // A covered manager may act on any covered outlet's document, so the call names the outlet itself.
  const ioOpts = outletOpts(item.locationId)
  const dq = usePolledQuery<AdjustmentRequest | StockCount | StockIoDocument>(
    () => (isIo ? api.getStockIo(item.id, ioOpts) : isAdj ? api.getAdjustmentRequest(item.id) : api.getStockCount(item.id)),
    [item.id, item.type],
    30000,
  )
  const [approveOpen, setApproveOpen] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const rejectKey = useRef(newIdempotencyKey())

  const isOwn = !!user && item.requestedBy === user.id

  const approve = async (n: string, key: string) => {
    const input = { note: n || undefined }
    if (isIo) await api.approveStockIo(item.id, input, key, ioOpts)
    else if (isAdj) await api.approveAdjustmentRequest(item.id, input, key)
    else await api.approveStockCount(item.id, input, key)
    setApproveOpen(false)
    await onDone()
  }

  const reject = async () => {
    setBusy(true)
    setErr(null)
    try {
      if (isIo) await api.rejectStockIo(item.id, { note: note.trim() }, rejectKey.current, ioOpts)
      else if (isAdj) await api.rejectAdjustmentRequest(item.id, { note: note.trim() }, rejectKey.current)
      else await api.rejectStockCount(item.id, { note: note.trim() }, rejectKey.current)
      await onDone()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menolak.')
    } finally {
      setBusy(false)
    }
  }

  const d = dq.data
  return (
    <>
      <Modal
        open
        onClose={onClose}
        size="xl"
        title={`${approvalTypeLabel(item.type)} ${item.number ?? ''}`}
        subtitle={`${item.locationName ?? ''} · diajukan ${item.requestedByName ?? '-'} · ${fmt(item.at)}`}
        footer={
          rejecting ? (
            <>
              <Button variant="secondary" className="flex-1" onClick={() => setRejecting(false)}>Kembali</Button>
              <Button className="flex-1" loading={busy} disabled={!note.trim()} onClick={reject}>Konfirmasi Tolak</Button>
            </>
          ) : (
            <>
              <Button variant="secondary" className="flex-1" onClick={() => setRejecting(true)}>Tolak</Button>
              <Button className="flex-1" disabled={isOwn || !d} onClick={() => setApproveOpen(true)}>Setujui</Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {isOwn && <Badge tone="warning">Pengajuan Anda sendiri. Tidak bisa disetujui oleh pengaju.</Badge>}
          {dq.error && <p role="alert" className="text-sm text-danger">{dq.error}</p>}
          {!d && !dq.error && <p className="text-sm text-ink-500">Memuat...</p>}
          {d && (isIo ? <StockIoDetailBody doc={d as StockIoDocument} /> : isAdj ? <AdjustmentBody r={d as AdjustmentRequest} /> : <CountBody c={d as StockCount} />)}
          {rejecting && (
            <Textarea
              label="Alasan penolakan *"
              rows={2}
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
                rejectKey.current = newIdempotencyKey() // a new note is a new request body
              }}
            />
          )}
          {err && <p role="alert" className="text-sm text-danger">{err}</p>}
        </div>
      </Modal>
      {approveOpen && <ApproveModal title="Setujui" onApprove={approve} onClose={() => setApproveOpen(false)} />}
    </>
  )
}
