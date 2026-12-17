import { useRef, useState } from 'react'
import type { SalesStaff, SalesStaffInput } from '@mandalika/api'
import { api } from '../../api'
import { errorText } from '../users/formError'
import { nextSaveAttempt, type SaveAttempt } from './salesStaffForm'

export const RELEASED_NOTE = 'Sales dilepas dari outlet Anda.'

export function useSalesStaffEditor(onSaved: (note: string | null) => Promise<void> | void) {
  const [editor, setEditor] = useState<{ entry: SalesStaff | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attempt = useRef<SaveAttempt | null>(null)
  const saving = useRef(false)

  const open = (entry: SalesStaff | null) => {
    if (saving.current) return
    attempt.current = null
    setError(null)
    setEditor({ entry })
  }

  const close = () => {
    if (saving.current) return
    attempt.current = null
    setEditor(null)
  }

  const save = async (input: SalesStaffInput, successNote: string | null) => {
    if (!editor || saving.current) return
    saving.current = true
    setBusy(true)
    setError(null)
    try {
      attempt.current = nextSaveAttempt(attempt.current, editor.entry?.id ?? null, input)
      const key = attempt.current.key
      const saved = editor.entry ? await api.updateSalesStaff(editor.entry.id, input, key) : await api.createSalesStaff(input, key)
      attempt.current = null
      setEditor(null)
      await onSaved(saved.outletIds.length === 0 ? RELEASED_NOTE : successNote)
    } catch (e: unknown) {
      setError(errorText(e, 'Gagal menyimpan. Coba lagi.'))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return { editor, busy, error, open, close, save }
}
