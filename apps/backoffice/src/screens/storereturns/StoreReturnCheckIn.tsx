import { useRef, useState } from 'react'
import type { StoreReturn } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { PackageCheck } from 'lucide-react'
import { api } from '../../api'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { useStockDocumentGuard } from '../../hooks/useStockDocumentGuard'
import { useConfirm } from '../../ui/ConfirmDialog'
import { Textarea, fieldClass } from '../../ui/Field'
import { notifyApprovalsChanged } from '../approvals/useApprovalCount'
import { buildCheckInBody, checkInNeedsNote, checkInRowError, MAX_NOTE_LEN, type CheckInRow } from './storeReturnForm'

interface StoreReturnCheckInProps {
  ret: StoreReturn
  /** Called after the check-in was recorded. */
  disabled: boolean
  onDone: (updated: StoreReturn) => void | Promise<void>
}

type Count = 'good' | 'damaged' | 'missing'
const COUNT_HEADS: ReadonlyArray<{ id: Count; label: string }> = [
  { id: 'good', label: 'Baik' },
  { id: 'damaged', label: 'Rusak' },
  { id: 'missing', label: 'Hilang' },
]

/** The warehouse's count of a sent Retur: Baik / Rusak / Hilang per line, which must add up to what was sent. */
export function StoreReturnCheckIn({ ret, onDone, disabled }: StoreReturnCheckInProps) {
  const [rows, setRows] = useState<CheckInRow[]>(() =>
    (ret.lines ?? []).map((l) => ({ lineId: l.id, sent: l.qty, good: String(l.qty), damaged: '0', missing: '0' })),
  )
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // One key per content: a retry after a lost response replays the same write; an edit mints a new one.
  const attempt = useRef<{ sig: string; key: string } | null>(null)

  const lines = ret.lines ?? []
  const needsNote = checkInNeedsNote(rows)
  const rowsOk = rows.length > 0 && rows.length === ret.lineCount && rows.every((r) => checkInRowError(r) === null)
  const noteOk = !needsNote || note.trim() !== ''
  const ask = useConfirm()
  const dirty = !!note || rows.some(r => r.good !== String(r.sent) || r.damaged !== '0' || r.missing !== '0')
  const savedRef = useStockDocumentGuard('retur', dirty, busy)
  const totals = COUNT_HEADS.map(c => rows.reduce((sum, row) => sum + Number(row[c.id]), 0))
  const summary = `${totals[0]} baik, ${totals[1]} rusak, ${totals[2]} hilang`
  const patch = (lineId: string, field: Count, value: string) =>
    setRows((rs) => rs.map((r) => (r.lineId === lineId ? { ...r, [field]: value } : r)))

  const submit = async () => {
    if (busy || disabled || !rowsOk || !noteOk) return
    const { confirmed } = await ask({
      title: `Terima retur ${ret.number}?`,
      consequence: `${ret.warehouseName} akan mencatat ${ret.totalQty} unit dari ${ret.outletName} dengan rincian ${summary}.`,
      initialFocus: 'cancel',
      cancelLabel: 'Periksa lagi',
      confirmLabel: 'Catat penerimaan',
    })
    if (!confirmed) return
    const body = buildCheckInBody(rows, note)
    const sig = JSON.stringify(body)
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: newIdempotencyKey() }
    setBusy(true)
    setErr(null)
    try {
      const updated = await api.checkInStoreReturn(ret.id, body, attempt.current.key)
      attempt.current = null
      notifyApprovalsChanged()
      savedRef.current = true
      await onDone(updated)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menerima retur.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card className="stock-doc-lines ret-count">
        <div className="stock-doc-section space-y-1">
          <h2>Terima di gudang</h2>
          <p className="text-sm text-ink-700">Cocokkan jumlah barang baik, rusak, dan hilang dengan jumlah yang dikirim untuk setiap produk.</p>
        </div>
        <fieldset disabled={busy}>
          <table aria-label="Hasil pemeriksaan gudang">
            <thead><tr>
              <th>Produk</th>
              <th className="stock-doc-num">Dikirim</th>
              {COUNT_HEADS.map(c => <th key={c.id} className="stock-doc-num">{c.label}</th>)}
            </tr></thead>
            <tbody>
              {rows.map(r => {
                const line = lines.find(l => l.id === r.lineId)
                const error = checkInRowError(r)
                const label = `${line?.productName ?? ''} ${line?.variantSize ?? ''}`.trim()
                return (
                  <tr key={r.lineId}>
                    <td>
                      <strong>{line?.productName}</strong> · {variantLabel(line?.variantSize ?? '')}
                      {error && <p id={'count-' + r.lineId} role="alert" className="text-sm text-danger">Total {error}.</p>}
                    </td>
                    <td className="stock-doc-num" data-col-label="Dikirim">{r.sent}</td>
                    {COUNT_HEADS.map(c => (
                      <td key={c.id} className="stock-doc-num" data-col-label={c.label}>
                        <input inputMode="numeric" className={fieldClass} aria-invalid={!!error}
                          aria-describedby={error ? 'count-' + r.lineId : undefined}
                          aria-label={`${c.label} ${label}`} value={r[c.id]}
                          onChange={e => patch(r.lineId, c.id, e.target.value)} />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="stock-doc-section">
            <Textarea label="Catatan (wajib bila ada Rusak atau Hilang)" required={needsNote} rows={2} maxLength={MAX_NOTE_LEN}
              error={!noteOk ? 'Jelaskan barang yang rusak atau hilang.' : undefined}
              value={note} onChange={e => setNote(e.target.value)}
              onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest' })} />
          </div>
        </fieldset>
      </Card>
      <div className="stock-doc-footer">
        {err && <p role="alert" className="basis-full text-sm text-danger">{err}</p>}
        <span aria-live="polite" className="mr-auto text-sm">{rowsOk ? summary : 'Periksa jumlah per produk'}</span>
        <Button icon={<PackageCheck size={16} />} loading={busy} disabled={disabled || !rowsOk || !noteOk} onClick={() => void submit()}>
          Terima di gudang
        </Button>
      </div>
    </>
  )
}
