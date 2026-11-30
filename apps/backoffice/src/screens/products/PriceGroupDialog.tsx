import { useState } from 'react'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'

export const GROUP_NAME_MAX = 40

type PriceGroupDialogProps = {
  /** Null for a new group, else the group being renamed. */
  group: { id: string; name: string } | null
  /** Resolves when saved; rejects with the server error, which is shown as it is. */
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}

const noop = () => {}

/** Add or rename a price group. A server error stays in the dialog so the name can be fixed. */
export function PriceGroupDialog({ group, onSubmit, onClose }: PriceGroupDialogProps) {
  const [name, setName] = useState(group?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()

  const submit = async () => {
    if (trimmed === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(trimmed)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan kelompok. Coba lagi.')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      size="sm"
      title={group ? 'Ubah nama kelompok' : 'Tambah kelompok harga'}
      onClose={busy ? noop : onClose}
      footer={
        <>
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={onClose}>Batal</Button>
          <Button className="flex-1" loading={busy} disabled={trimmed === ''} onClick={() => void submit()}>Simpan</Button>
        </>
      }
    >
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <label htmlFor="price-group-name" className="mb-1 block text-xs font-bold text-ink-700">Nama kelompok</label>
        <input
          id="price-group-name"
          autoFocus
          value={name}
          maxLength={GROUP_NAME_MAX}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-xl border border-paper-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-strong"
        />
        {error && <p role="alert" className="mt-3 rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{error}</p>}
      </form>
    </Modal>
  )
}
