import { useRef, useState } from 'react'
import type { SyncReviewItem, SyncReviewResolution } from '@mandalika/api'
import { ChevronDown } from 'lucide-react'
import { api } from '../../api'
import { useUnsavedChanges } from '../../lib/useUnsavedChanges'
import { Button } from '../../ui/Button'
import { ConfirmDialog, useConfirm } from '../../ui/ConfirmDialog'
import { Textarea } from '../../ui/Field'
import { MessageStrip } from '../../ui/MessageStrip'
import { SlideOver } from '../../ui/SlideOver'
import { fmtWib, isStale, payloadSummary, reasonLabel, refundReviewLabel, reviewFreshness, typeLabel } from './reviewLabels'
import { SYNC_REVIEW_CHANGED } from './useSyncReviewCount'

const NOTE_MAX = 500

interface Props {
  item: SyncReviewItem
  current?: SyncReviewItem
  loadError: boolean
  onRetry: () => void
  onClose: () => void
  onResolved: (result: SyncReviewResolution, note: string) => void
}

function TechnicalDetails({ item }: { item: SyncReviewItem }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-t border-paper-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between gap-3 py-3 font-semibold">
        Detail teknis <ChevronDown aria-hidden size={16} className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div className="space-y-3">
          <dl className="space-y-3">
            <div><dt>Kode alasan</dt><dd className="font-mono">{item.reviewCode || '—'}</dd></div>
            <div><dt>Kunci sinkron</dt><dd className="font-mono">{item.idempotencyKey}</dd></div>
            {item.lastError && item.lastError !== item.reviewReason && <div><dt>Error terakhir</dt><dd>{item.lastError}</dd></div>}
          </dl>
          <pre tabIndex={0} aria-label="Data dari tablet" className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-ink-900 p-4 text-xs text-paper-0">
            {JSON.stringify(item.payload, null, 2)}
          </pre>
        </div>
      )}
    </div>
  )
}

export function SyncReviewDetail({ item, current, loadError, onRetry, onClose, onResolved }: Props) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const ask = useConfirm()
  const trimmed = note.trim()
  const length = [...trimmed].length
  const dirty = !!note
  // Not on the list now is unknown (another page, still loading), not resolved: the note stays editable, but nothing is
  // sent for an item whose state we cannot see, because the server does not compare the reason or payload.
  const freshness = reviewFreshness(item, current)
  const changed = freshness === 'changed'
  const blocked = freshness !== 'same' || loadError || !!item.resolvedAt
  if (confirming && blocked) setConfirming(false)
  const lastReported = current?.lastReportedAt ?? item.lastReportedAt
  const moved = item.capturedOutletName && item.capturedOutletId !== item.outletId
  const summary = payloadSummary(item.type, item.payload ?? {})
  const reason = refundReviewLabel(item.reviewReason) ?? item.reviewReason
  const reference = item.payload?.orderNumber ?? item.payload?.transferId
  const title = `${typeLabel(item.type)} · ${item.outletName}`
  const mayLeave = async () => !pending.current && (!dirty || (await ask({
    title: 'Buang catatan?', consequence: 'Catatan penyelesaian belum disimpan dan akan hilang.',
    confirmLabel: 'Buang catatan', cancelLabel: 'Lanjut edit', tone: 'danger',
  })).confirmed)
  useUnsavedChanges(dirty || saving, mayLeave)

  const resolve = async () => {
    if (pending.current || blocked || !trimmed || length > NOTE_MAX) return
    pending.current = true
    setSaving(true)
    setError(null)
    try {
      const result = await api.resolveSyncReviewItem(item.idempotencyKey, trimmed)
      window.dispatchEvent(new Event(SYNC_REVIEW_CHANGED))
      onResolved(result, trimmed)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyelesaikan item.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return (
    <SlideOver open docked title={title} dirty={dirty && !saving} onClose={() => { if (!pending.current) onClose() }}
      footer={
        <div className="space-y-3">
          {loadError && <MessageStrip tone="error">Data terbaru gagal dimuat. <Button variant="secondary" onClick={onRetry}>Coba lagi</Button></MessageStrip>}
          {!loadError && changed && !item.resolvedAt && <MessageStrip tone="warning">Item berubah. Periksa kembali dari daftar terbaru.</MessageStrip>}
          {!loadError && freshness === 'unknown' && !item.resolvedAt && <MessageStrip tone="info">
            Item ini tidak ada di halaman yang dimuat sekarang, jadi statusnya belum diketahui. Catatan Anda tetap ada. Buka lagi item ini dari daftar terbaru sebelum menandai selesai.
          </MessageStrip>}
          <SlideOver.Footer>
            <Button variant="secondary" disabled={saving} onClick={async () => { if (await mayLeave()) onClose() }}>{item.resolvedAt ? 'Kembali' : 'Batal'}</Button>
            {!item.resolvedAt && <Button disabled={blocked || !trimmed || length > NOTE_MAX} loading={saving}
              onClick={() => { setError(null); setConfirming(true) }}>Tandai selesai</Button>}
          </SlideOver.Footer>
        </div>
      }>
      <div className="sync-detail space-y-5 text-sm">
        {item.appliedOnServer && <MessageStrip tone="success">Sudah masuk ke server</MessageStrip>}
        <MessageStrip tone={item.resolvedAt ? 'info' : 'warning'} title={reasonLabel(item.reviewCode)}>
          {reason || 'Server tidak memberikan keterangan tambahan.'}
        </MessageStrip>
        {item.resolvedAt && (
          <section className="sync-resolution space-y-2 rounded-md p-4">
            <h3>Catatan penyelesaian</h3>
            <p className="whitespace-pre-wrap">{item.resolutionNote}</p>
            <p className="text-ink-700">{item.resolvedByName || '—'} · {fmtWib(item.resolvedAt)} WIB</p>
          </section>
        )}
        {summary.length > 0 && <section className="space-y-3">
          <h3>Rincian aktivitas</h3>
          <dl className="sync-facts">
            {summary.map(([label, value]) => (
              <div key={label} className={label === 'Barang' || label === 'Pengganti' ? 'col-span-full' : undefined}>
                <dt>{label}</dt><dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>}
        <section className="space-y-3 border-t border-paper-2 pt-4">
          <h3>Riwayat tablet</h3>
          <dl className="sync-facts">
            <div><dt>Kasir</dt><dd>{item.ownerName || '—'}</dd></div>
            <div><dt>Dilaporkan oleh</dt><dd>{current?.reportedByName || item.reportedByName || '—'}</dd></div>
            <div><dt>Dibuat di tablet</dt><dd>{fmtWib(item.clientCreatedAt)} WIB</dd></div>
            <div><dt>Outlet asal</dt><dd>{moved ? item.capturedOutletName : item.outletName}</dd></div>
            <div><dt>Laporan pertama</dt><dd>{fmtWib(item.firstReportedAt)} WIB</dd></div>
            <div><dt>Laporan terakhir</dt><dd>{fmtWib(lastReported)} WIB</dd></div>
          </dl>
          {!item.resolvedAt && isStale(lastReported) && <p className="text-warn-strong">Tablet belum melaporkan item ini lagi selama lebih dari 3 hari.</p>}
        </section>
        {!item.resolvedAt && (
          <div className="border-t border-paper-2 pt-4">
            <Textarea label={<>Catatan penyelesaian <span aria-hidden="true" className="text-danger">*</span></>} required
              aria-label="Catatan penyelesaian" value={note} rows={3} readOnly={saving}
              placeholder="Jelaskan pemeriksaan dan tindakan yang dilakukan"
              onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest' })}
              onChange={e => setNote(e.target.value)}
              hint={`${length} dari ${NOTE_MAX} karakter`}
              error={length > NOTE_MAX ? 'Gunakan maksimal 500 karakter.' : dirty && !length ? 'Isi catatan penyelesaian.' : undefined} />
          </div>
        )}
        <TechnicalDetails item={item} />
      </div>
      <ConfirmDialog open={confirming && !blocked} title="Tandai item selesai?"
        consequence={<span className="block space-y-3">
          <strong className="block">{title}{typeof reference === 'string' && ` · ${reference}`}</strong>
          <span className="block max-h-36 overflow-y-auto whitespace-pre-wrap">{trimmed}</span>
          <span className="block">Item akan dihapus dari antrean tablet saat terhubung kembali. Perbaikan transaksi dilakukan terpisah.</span>
        </span>}
        initialFocus="cancel" cancelLabel="Periksa lagi" confirmLabel="Ya, selesaikan" busy={saving} error={error}
        onCancel={() => { if (!pending.current) setConfirming(false) }} onConfirm={resolve} />
    </SlideOver>
  )
}
