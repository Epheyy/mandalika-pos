import { useRef, useState } from 'react'
import { ApiError, type ErpOutboxItem } from '@mandalika/api'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { ERP_STATUS } from '../../lib/labels/erp'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { MessageStrip } from '../../ui/MessageStrip'
import { SlideOver } from '../../ui/SlideOver'
import { Button } from '../../ui/Button'
import { StatusBadge } from '../../ui/StatusBadge'
import { canRetry, humanReason, kindLabel, locationText, refText, retryConsequence, showsNextAttempt } from './erpOutboxFormat'
import { fmtTime } from './fmtTime'

interface Props {
  item: ErpOutboxItem | null
  onClose: () => void
  onChanged: () => void
}

export function ErpOutboxDetail({ item, onClose, onChanged }: Props) {
  if (!item) return null
  return <DetailView key={item.id} item={item} onClose={onClose} onChanged={onChanged} />
}

function DetailView({ item, onClose, onChanged }: { item: ErpOutboxItem; onClose: () => void; onChanged: () => void }) {
  const q = usePolledQuery(() => api.getErpOutbox(item.id), [item.id], 30000)
  const inFlight = useRef(false)
  const [asking, setAsking] = useState<ErpOutboxItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<'queued' | 'conflict' | null>(null)
  const d = q.data ?? item
  const reason = humanReason(d)
  const eligible = !!q.data && !q.error && !outcome && canRetry(d.status, d.holdReason)

  const confirmRetry = async () => {
    if (inFlight.current || !asking) return
    // A poll can change the consequences while the user reads the confirmation.
    if (!eligible || asking.status !== d.status || asking.updatedAt !== d.updatedAt ||
      asking.holdReason !== d.holdReason || asking.lastHttpStatus !== d.lastHttpStatus) {
      setAsking(null)
      setError('Data dokumen berubah. Periksa kembali sebelum mengirim ulang.')
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await api.retryErpOutbox(item.id)
      setOutcome('queued')
    } catch (e: unknown) {
      if (!(e instanceof ApiError && e.status === 409)) {
        setError(e instanceof Error ? e.message : 'Gagal mengirim ulang')
        return
      }
      setOutcome('conflict')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
    setAsking(null)
    void q.refetch()
    onChanged()
  }

  return (
    <>
      <SlideOver
        open docked dirty={false}
        onClose={() => { if (!inFlight.current) onClose() }}
        title="Detail dokumen"
        footer={
          <SlideOver.Footer>
            <Button variant="secondary" disabled={busy} onClick={onClose}>Tutup detail</Button>
            {eligible && (
              <Button onClick={() => { setError(null); setAsking(d) }}>Kirim ulang</Button>
            )}
          </SlideOver.Footer>
        }
      >
        <div className="erp-detail">
          <div className="erp-detail-heading">
            <div><h3>{refText(d)}</h3><p>{kindLabel(d.kind)}</p></div>
            <StatusBadge map={ERP_STATUS} value={d.status} />
          </div>
          {outcome === 'queued' && <MessageStrip tone="success">Dokumen dijadwalkan ulang.</MessageStrip>}
          {outcome === 'conflict' && <MessageStrip tone="warning">Status dokumen berubah. Pengiriman ulang tidak diproses.</MessageStrip>}
          {!asking && error && <MessageStrip tone="warning">{error}</MessageStrip>}
          {q.loading && <p role="status">Memuat detail dokumen…</p>}
          {q.error && (
            <MessageStrip tone="error">
              Detail terbaru gagal dimuat. Periksa kembali sebelum mengirim ulang.
              <Button variant="secondary" className="mt-2 block" onClick={() => void q.refetch()}>Coba lagi</Button>
            </MessageStrip>
          )}
          {reason && <MessageStrip tone={d.status === 'dead' ? 'error' : 'warning'}>{reason}</MessageStrip>}
          <dl>
            <div><dt>Lokasi</dt><dd>{locationText(d)}</dd></div>
            <div><dt>Percobaan</dt><dd>{d.attempts}</dd></div>
            <div><dt>Dibuat</dt><dd>{fmtTime(d.createdAt)}</dd></div>
            <div><dt>Diperbarui</dt><dd>{fmtTime(d.updatedAt)}</dd></div>
            <div><dt>HTTP terakhir</dt><dd>{d.lastHttpStatus ?? '—'}</dd></div>
            {showsNextAttempt(d.status)
              ? <div><dt>Percobaan berikutnya</dt><dd>{fmtTime(d.nextAttemptAt)}</dd></div>
              : <div><dt>Terkirim</dt><dd>{fmtTime(d.deliveredAt)}</dd></div>}
            <div className="col-span-full"><dt>ID dokumen</dt><dd>{d.documentId}</dd></div>
          </dl>
          <details>
            <summary>Detail teknis</summary>
            <dl>
              <div><dt>Alasan ditahan</dt><dd>{d.holdReason || '—'}</dd></div>
              <div><dt>Kesalahan terakhir</dt><dd>{d.lastError || '—'}</dd></div>
              {q.data?.payload != null && (
                <div className="col-span-full"><dt>Payload</dt><dd><pre>{JSON.stringify(q.data.payload, null, 2)}</pre></dd></div>
              )}
              {q.data?.erpResponse != null && (
                <div className="col-span-full"><dt>Respons ERP</dt><dd><pre>{JSON.stringify(q.data.erpResponse, null, 2)}</pre></dd></div>
              )}
            </dl>
          </details>
        </div>
      </SlideOver>
      <ConfirmDialog
        open={!!asking}
        title={`Kirim ulang ${refText(item)}?`}
        consequence={retryConsequence(asking ?? d)}
        confirmLabel="Kirim ulang"
        busy={busy}
        error={error}
        onConfirm={confirmRetry}
        onCancel={() => { if (!inFlight.current) { setAsking(null); setError(null) } }}
      />
    </>
  )
}
