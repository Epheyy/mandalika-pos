import { useRef, useState } from 'react'
import { approveErrorMessage, newIdempotencyKey } from '../../lib/inventoryApproval'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Field'
import { Modal } from '../../ui/Modal'

interface ApproveModalProps {
  title: string
  /** Performs the approve call; the idempotency key stays the same across retries of this opening. */
  onApprove: (note: string, idemKey: string) => Promise<void>
  onClose: () => void
}

/** Approval confirmation: an optional note and Setujui. No PIN; role, coverage and four-eyes are checked by the server. */
export function ApproveModal({ title, onApprove, onClose }: ApproveModalProps) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const keyRef = useRef(newIdempotencyKey())

  const submit = async () => {
    setBusy(true)
    setErr(null)
    try {
      await onApprove(note.trim(), keyRef.current)
    } catch (e: unknown) {
      setErr(approveErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={title}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>Batal</Button>
          <Button className="flex-1" onClick={submit} loading={busy}>Setujui</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input label="Catatan" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </div>
    </Modal>
  )
}
