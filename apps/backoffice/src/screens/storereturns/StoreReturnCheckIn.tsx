import { useRef, useState } from 'react'
import type { StoreReturn } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { PackageCheck } from 'lucide-react'
import { api } from '../../api'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Textarea, fieldClass } from '../../ui/Field'
import { notifyApprovalsChanged } from '../approvals/useApprovalCount'
import { buildCheckInBody, checkInNeedsNote, checkInRowError, MAX_NOTE_LEN, type CheckInRow } from './storeReturnForm'

interface StoreReturnCheckInProps {
  ret: StoreReturn
  /** Called after the check-in was recorded. */
  onDone: () => void | Promise<void>
}

type Count = 'good' | 'damaged' | 'missing'
const COUNT_HEADS: ReadonlyArray<{ id: Count; label: string }> = [
  { id: 'good', label: 'Baik' },
  { id: 'damaged', label: 'Rusak' },
  { id: 'missing', label: 'Hilang' },
]

/** The warehouse's count of a sent Retur: Baik / Rusak / Hilang per line, which must add up to what was sent. */
export function StoreReturnCheckIn({ ret, onDone }: StoreReturnCheckInProps) {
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
  const rowsOk = rows.every((r) => checkInRowError(r) === null)
  const noteOk = !needsNote || note.trim() !== ''
  const patch = (lineId: string, field: Count, value: string) =>
    setRows((rs) => rs.map((r) => (r.lineId === lineId ? { ...r, [field]: value } : r)))

  const submit = async () => {
    const body = buildCheckInBody(rows, note)
    const sig = JSON.stringify(body)
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: newIdempotencyKey() }
    setBusy(true)
    setErr(null)
    try {
      await api.checkInStoreReturn(ret.id, body, attempt.current.key)
      attempt.current = null
      notifyApprovalsChanged()
      await onDone()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menerima retur.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-5 space-y-4">
      <h3 className="text-sm font-black text-ink-900">Terima di gudang</h3>
      <table className="w-full">
        <thead>
          <tr className="border-b border-paper-2 bg-paper-1">
            {['Produk', 'Ukuran', 'Dikirim', 'Baik', 'Rusak', 'Hilang'].map((h) => (
              <th key={h} className="text-left px-4 py-2 text-xs font-black text-ink-700 uppercase tracking-wider">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-paper-2">
          {rows.map((r) => {
            const line = lines.find((l) => l.id === r.lineId)
            const error = checkInRowError(r)
            const label = `${line?.productName ?? ''} ${line?.variantSize ?? ''}`.trim()
            return (
              <tr key={r.lineId} className="align-top">
                <td className="px-4 py-2 text-sm font-bold text-ink-900">{line?.productName}</td>
                <td className="px-4 py-2 text-sm text-ink-700">{variantLabel(line?.variantSize ?? '')}</td>
                <td className="px-4 py-2 text-sm text-ink-700">{r.sent}</td>
                {COUNT_HEADS.map((c, i) => (
                  <td key={c.id} className="px-4 py-2 w-28">
                    <input
                      type="number" min={0} step={1} className={`${fieldClass} py-1.5`}
                      aria-label={`${c.label} ${label}`} value={r[c.id]}
                      onChange={(e) => patch(r.lineId, c.id, e.target.value)}
                    />
                    {i === 2 && error && <p role="alert" className="mt-1 text-xs font-bold text-danger whitespace-nowrap">{error}</p>}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      <Textarea
        label="Catatan (wajib bila ada Rusak atau Hilang)" rows={2} maxLength={MAX_NOTE_LEN}
        value={note} onChange={(e) => setNote(e.target.value)}
      />
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <Button icon={<PackageCheck className="w-4 h-4" />} loading={busy} disabled={!rowsOk || !noteOk} onClick={() => void submit()}>
        Terima di gudang
      </Button>
    </Card>
  )
}
