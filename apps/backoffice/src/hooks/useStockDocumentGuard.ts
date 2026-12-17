import { useRef } from 'react'
import { useUnsavedChanges } from '../lib/useUnsavedChanges'
import { useConfirm } from '../ui/ConfirmDialog'

export function useStockDocumentGuard(document: 'permintaan' | 'retur', dirty: boolean, busy: boolean) {
  const ask = useConfirm()
  const saved = useRef(false)
  useUnsavedChanges(dirty || busy, async () => {
    if (saved.current) return true
    if (busy) return false
    return (await ask({
      title: 'Buang perubahan?',
      consequence: `Perubahan pada ${document} ini belum disimpan dan akan hilang.`,
      confirmLabel: 'Buang perubahan',
      cancelLabel: 'Lanjut edit',
      tone: 'danger',
    })).confirmed
  })
  return saved
}
