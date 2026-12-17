import { useRef, useState } from 'react'
import type { AdjustmentRequest, ApprovalQueueItem, StockCount, StockIoDocument, StoreReturn } from '@mandalika/api'
import { ApiError } from '@mandalika/api'
import { EVENT_LABEL, fmtDateTime } from '../requisitions/requisitionStatus'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import {
  approveErrorMessage,
  countDetailRows,
  newIdempotencyKey,
  reasonLabel,
  signed,
} from '../../lib/inventoryApproval'
import { MessageStrip } from '../../ui/MessageStrip'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { adjustmentStrip, type AdjustmentStrip } from './approvalStrip'
import { approvalTypeLabel } from './approvalFilters'
import { StockIoDetailBody } from '../stockio/StockIoDetail'
import { StoreReturnDetailBody } from '../storereturns/StoreReturnDetail'
import { approveApprovalItem, loadApprovalDetail, rejectApprovalItem } from './approvalActions'

interface ApprovalDetailProps {
  item: ApprovalQueueItem
  onClose: () => void
  /** Also refresh the queue when a document is no longer pending. */
  onDone: (outcome?: 'approved' | 'rejected') => void | Promise<void>
}

function Row({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="shrink-0 text-ink-700">{k}</span>
      <span className="min-w-0 font-medium text-ink-900 text-right">{v}</span>
    </div>
  )
}

function Strip({ strip }: { strip: AdjustmentStrip }) {
  return (
    <dl className="approval-comparison grid grid-cols-3" aria-label="Perbandingan stok">
      {strip.cells.map((c) => (
        <div key={c.title}>
          <dt className="text-xs font-medium text-ink-700">{c.title}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{c.value}</dd>
          <dd className="mt-0.5 text-xs text-ink-700">{c.note}</dd>
        </div>
      ))}
    </dl>
  )
}

function AdjustmentBody({ r }: { r: AdjustmentRequest }) {
  const strip = adjustmentStrip(r)
  return (
    <div className="space-y-4">
      <Row k="Produk" v={`${r.productName ?? r.productId} · ${r.variantSize}`} />
      <Strip strip={strip} />
      <Row k="Alasan" v={reasonLabel(r.reasonCode)} />
      {r.reasonText && <Row k="Keterangan" v={r.reasonText} />}
      {strip.goesNegative && (
        <MessageStrip tone="error">Stok akan menjadi {strip.resultingQty} unit setelah disetujui.</MessageStrip>
      )}
      {strip.drifted && (
        <MessageStrip tone="warning">
          Stok berubah sejak diajukan. Selisih {signed(strip.delta)} unit akan diterapkan pada stok saat ini.
        </MessageStrip>
      )}
      {(r.events ?? []).length > 0 && (
        <div className="pt-2 border-t border-paper-2">
          <h3 className="mb-2">Riwayat</h3>
          {(r.events ?? []).map((e) => (
            <p key={e.id} className="text-sm text-ink-700">{fmtDateTime(e.at)} · {EVENT_LABEL[e.action] ?? e.action} · {e.actorName ?? '-'}{e.note ? ` · ${e.note}` : ''}</p>
          ))}
        </div>
      )}
    </div>
  )
}

function CountBody({ c }: { c: StockCount }) {
  const lines = countDetailRows(c.items)
  return (
    <div className="space-y-4">
      <Row k="Alasan opname" v={reasonLabel(c.reasonCode)} />
      {c.reasonText && <Row k="Keterangan" v={c.reasonText} />}
      {c.rejectedNote && <p className="text-xs text-danger bg-danger-bg rounded-xl p-3">Ditolak sebelumnya: {c.rejectedNote}</p>}
      <h3>Selisih opname ({lines.length})</h3>
      {lines.length === 0 ? <p>Tidak ada selisih pada produk yang dihitung.</p> : (
        <table aria-label="Selisih opname" className="w-full">
          <thead className="bg-paper-1">
            <tr>{['Produk', 'Varian', 'Acuan', 'Aktual', 'Selisih', 'Alasan'].map((h) => (
              <th key={h} className="text-left" data-quantity={['Acuan', 'Aktual', 'Selisih'].includes(h) ? '' : undefined}>{h}</th>
            ))}</tr>
          </thead>
          <tbody className="divide-y divide-paper-2">
            {lines.map(({ item: i, diff, reference }) => (
              <tr key={`${i.productId}|${i.variantSize}`}>
                <td data-col-label="Produk" className="px-3 py-1.5 text-sm font-medium text-ink-900">{i.productName}</td>
                <td data-col-label="Varian" className="px-3 py-1.5 text-xs text-ink-700">{i.variantSize}</td>
                <td data-col-label="Acuan" data-quantity="" className="px-3 py-1.5 text-sm">{reference}</td>
                <td data-col-label="Aktual" data-quantity="" className="px-3 py-1.5 text-sm">{i.actualQty ?? '-'}</td>
                <td data-col-label="Selisih" data-quantity="" className="px-3 py-1.5 text-sm font-semibold">{signed(diff)}</td>
                <td data-col-label="Alasan" className="px-3 py-1.5 text-xs text-ink-700">
                  {i.reasonCode ? reasonLabel(i.reasonCode) : '-'}{i.reasonText ? `: ${i.reasonText}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** Detail + actions for one queue item (adjustment request, submitted stock count, Stok Masuk/Keluar document or Retur ke Gudang). */
export function ApprovalDetail({ item, onClose, onDone }: ApprovalDetailProps) {
  const { user } = useAuth()
  const isAdj = item.type === 'adjustment'
  const isIo = item.type === 'stock_io'
  const isReturn = item.type === 'store_return'
  const dq = usePolledQuery<AdjustmentRequest | StockCount | StockIoDocument | StoreReturn>(
    () => loadApprovalDetail(api, item),
    [item.id, item.type],
    30000,
  )
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null)
  const [notes, setNotes] = useState({ approve: '', reject: '' })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)
  const attempt = useRef<{ action: string; note: string; key: string } | null>(null)
  const d = dq.data
  const submitter = d && ('requestedBy' in d ? d.requestedBy : 'submittedBy' in d ? d.submittedBy : undefined)
  const isOwn = !!user && (item.requestedBy === user.id || submitter === user.id)
  // Only a count can be returned for recount by the submitter. The server also
  // checks the actor's role, outlet coverage and participation in the document.
  const canReject = !isOwn || item.type === 'count'
  const submittedAt = d && ('requestedAt' in d ? d.requestedAt : d.submittedAt)
  const changed = !!d && (d.id !== item.id || d.status !== (isReturn ? 'submitted' : 'pending_approval')
    || (!!submittedAt && Date.parse(submittedAt) !== Date.parse(item.at)))
  const ready = !!d && !dq.error && !changed
  const rejecting = decision === 'reject'
  const note = decision ? notes[decision] : ''
  const valid = !rejecting || !!note.trim()
  const allowed = ready && (rejecting ? canReject : !isOwn)
  const dirty = !!(notes.approve || notes.reject)

  const submit = async () => {
    if (!decision || !allowed || !valid || lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    const text = note.trim()
    // An unchanged retry uses the same key. Edited text or another decision is a new request.
    if (attempt.current?.action !== decision || attempt.current.note !== text) {
      attempt.current = { action: decision, note: text, key: newIdempotencyKey() }
    }
    try {
      const send = rejecting ? rejectApprovalItem : approveApprovalItem
      await send(api, item, text, attempt.current.key)
      await onDone(rejecting ? 'rejected' : 'approved')
    } catch (e: unknown) {
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        setError('Hasil belum dapat dipastikan. Periksa kembali status pengajuan sebelum mencoba lagi.')
      } else {
        setError(rejecting ? (e instanceof Error ? e.message : 'Gagal menolak pengajuan.') : approveErrorMessage(e))
      }
      await dq.refetch()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const result = isAdj && d ? adjustmentStrip(d as AdjustmentRequest).resultingQty : null
  const consequence = rejecting
    ? item.type === 'count' ? 'Opname akan dikembalikan untuk dihitung ulang.' : 'Pengajuan akan ditolak tanpa mengubah stok.'
    : isReturn ? 'Retur dapat dikirim ke gudang. Stok outlet berkurang saat barang dikirim.'
      : result !== null ? `Stok akan menjadi ${result} unit jika stok saat ini tetap sama.`
        : 'Perubahan pada setiap baris akan diterapkan ke stok.'
  const close = () => {
    if (lock.current) return
    if (changed) void onDone()
    else onClose()
  }
  const footer = (
    <SlideOver.Footer>
      {decision ? (
        <>
          <Button variant="secondary" disabled={busy} onClick={() => {
            setDecision(null)
            setError(null)
            setTouched(false)
          }}>Kembali</Button>
          <Button variant={rejecting ? 'danger' : 'primary'} aria-disabled={busy}
            disabled={!allowed} onClick={() => {
              if (!valid) {
                setTouched(true)
                document.getElementById('approval-note')?.focus()
              } else void submit()
            }}>
            {busy ? 'Memproses…' : rejecting ? 'Ya, tolak' : 'Ya, setujui'}
          </Button>
        </>
      ) : !ready || (isOwn && !canReject) ? (
        <Button variant="secondary" onClick={close}>Kembali ke antrean</Button>
      ) : (
        <>
          <Button variant="secondary" onClick={() => setDecision('reject')}>Tolak</Button>
          {!isOwn && <Button onClick={() => setDecision('approve')}>Setujui</Button>}
        </>
      )}
    </SlideOver.Footer>
  )

  return (
    <SlideOver open docked width={isAdj ? 'md' : 'lg'} title={item.number || approvalTypeLabel(item.type)}
      subtitle={approvalTypeLabel(item.type)} onClose={close} footer={footer} dirty={dirty && !busy}>
      <div className="approval-review space-y-5" data-document={item.type} aria-busy={busy}>
        <div className="space-y-2">
          <Row k={item.locationType === 'warehouse' ? 'Gudang' : 'Outlet'} v={item.locationName || '—'} />
          <Row k="Pengaju" v={item.requestedByName ?? '—'} />
          <Row k="Diajukan" v={fmtDateTime(item.at)} />
        </div>
        {dq.error && (
          <MessageStrip tone="error">
            <p>Rincian pengajuan gagal dimuat.</p>
            <Button variant="secondary" className="mt-2" disabled={busy} onClick={() => void dq.refetch()}>Coba lagi</Button>
          </MessageStrip>
        )}
        {changed && <MessageStrip tone="warning">Status atau isi pengajuan berubah. Buka kembali dari antrean terbaru.</MessageStrip>}
        {!d && !dq.error && <p role="status">Memuat rincian…</p>}
        {isOwn && <MessageStrip tone="info">Anda mengajukan dokumen ini. Persetujuan harus dilakukan oleh pengguna lain.</MessageStrip>}
        {ready && (
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-y border-paper-2 py-3">
            <span>Selisih bersih · {item.lines} baris</span>
            <strong className="text-xl tabular-nums">{signed(item.netDelta)} unit</strong>
          </div>
        )}
        {decision && (
          <div className="space-y-3">
            <h3>{rejecting ? 'Tolak pengajuan?' : 'Setujui pengajuan?'}</h3>
            {ready && <p className={!rejecting && result !== null && result < 0 ? 'font-semibold text-danger' : undefined}>{consequence}</p>}
            <Textarea id="approval-note" autoFocus label={rejecting ? 'Alasan penolakan *' : 'Catatan (opsional)'}
              value={note} rows={2} required={rejecting} readOnly={busy || !allowed}
              error={touched && !valid ? 'Isi alasan penolakan.' : undefined}
              onBlur={() => setTouched(true)}
              onChange={e => { setNotes({ ...notes, [decision]: e.target.value }); setError(null) }} />
            {error && <MessageStrip tone="error">{error}</MessageStrip>}
          </div>
        )}
        {ready && (isReturn ? <StoreReturnDetailBody ret={d as StoreReturn} /> : isIo ? <StockIoDetailBody doc={d as StockIoDocument} /> : isAdj ? <AdjustmentBody r={d as AdjustmentRequest} /> : <CountBody c={d as StockCount} />)}
      </div>
    </SlideOver>
  )
}
