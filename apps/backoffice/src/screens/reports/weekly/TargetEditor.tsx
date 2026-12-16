import { useCallback, useEffect, useState } from 'react'
import { ApiError, type BottleTargetMonth } from '@mandalika/api'
import { api } from '../../../api'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { useConfirm } from '../../../ui/ConfirmDialog'
import type { SaveBarStatus } from '../../../ui/SaveBar'
import { OverridesDialog } from './OverridesDialog'
import { TargetEditorView } from './TargetEditorView'
import { previousMonth } from './weeklyAchievement'
import {
  changedRows,
  clearedRows,
  dirtyItems,
  fillFromPrevious,
  lastEditText,
  rowError,
  toDraft,
  withOverrides,
  withValue,
  type DraftRow,
} from './targetDraft'
import { monthLabel, monthOptions } from './weeklyView'

interface Props {
  /** The month the report was showing. */
  initialMonth: string
  thisMonth: string
  /** Back to the report (the router's back when the report opened this). */
  onBack: () => void
}

type Load = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; saved: BottleTargetMonth }

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : 'Terjadi kesalahan.')
const names = (rows: readonly { outletName: string }[]): string => rows.map((r) => r.outletName).join(', ')

/**
 * Atur target. The draft is the user's own copy of the month: nothing a refetch brings (there is no polling here) or
 * a failed save replaces it. A save sends only changed rows with the version they were read at; the server answers with
 * the fresh month, which becomes the new saved state.
 */
export function TargetEditor({ initialMonth, thisMonth, onBack }: Props) {
  const confirm = useConfirm()
  const [month, setMonth] = useState(initialMonth)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [draft, setDraft] = useState<DraftRow[]>([])
  const [status, setStatus] = useState<SaveBarStatus>('idle')
  const [message, setMessage] = useState<string | undefined>()
  const [conflict, setConflict] = useState<string | null>(null)
  const [copyInfo, setCopyInfo] = useState<string | null>(null)
  const [copying, setCopying] = useState(false)
  const [overridesFor, setOverridesFor] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setLoad({ state: 'loading' })
    setDraft([])
    setStatus('idle')
    setConflict(null)
    setCopyInfo(null)
    api.getBottleTargets(month).then(
      (saved) => {
        if (!live) return
        setLoad({ state: 'ready', saved })
        setDraft(toDraft(saved.outlets))
      },
      (e: unknown) => live && setLoad({ state: 'error', error: messageOf(e) }),
    )
    return () => {
      live = false
    }
  }, [month, attempt])

  const saved = load.state === 'ready' ? load.saved.outlets : []
  const changed = changedRows(saved, draft)
  const dirty = changed.length > 0
  const errors = Object.fromEntries(draft.flatMap((r) => { const e = rowError(r, month); return e ? [[r.outletId, e] as const] : [] }))
  const bad = draft.filter((r) => errors[r.outletId])
  let blockedReason: string | null = null
  if (conflict) blockedReason = 'Muat ulang dulu: data sudah diubah orang lain.'
  else if (bad.length > 0) blockedReason = `Perbaiki ${bad.length} baris dulu: ${names(bad)}.`

  const askDiscard = useCallback(
    async (title = 'Buang perubahan target?', confirmLabel = 'Buang perubahan') =>
      (await confirm({ title, consequence: 'Target yang diubah belum disimpan. Kalau dilanjutkan, perubahan ini hilang.', confirmLabel, cancelLabel: 'Lanjut edit', tone: 'danger' })).confirmed,
    [confirm],
  )
  useUnsavedChanges(dirty, () => askDiscard())

  const changeMonth = async (next: string) => {
    if (next === month) return
    if (dirty && !(await askDiscard())) return
    setMonth(next)
  }

  const reload = async () => {
    if (dirty && !(await askDiscard('Muat ulang dan buang perubahan?', 'Muat ulang'))) return
    setAttempt((n) => n + 1)
  }

  const save = async () => {
    const cleared = clearedRows(saved, draft)
    if (cleared.length > 0) {
      const ok = await confirm({
        title: `Hapus target ${cleared.length} outlet?`,
        consequence: `Target ${names(cleared)} akan dihapus dan outlet kembali "belum diatur".`,
        confirmLabel: 'Hapus dan simpan',
        cancelLabel: 'Batal',
        tone: 'danger',
      })
      if (!ok.confirmed) return
    }
    setStatus('saving')
    setMessage(undefined)
    try {
      const fresh = await api.saveBottleTargets({ month, items: dirtyItems(saved, draft) })
      setLoad({ state: 'ready', saved: fresh })
      setDraft(toDraft(fresh.outlets))
      setStatus('saved')
      setMessage('Target disimpan.')
    } catch (e) {
      // The draft stays as it is; a 409 means someone else saved first, and nothing of this save was stored.
      if (e instanceof ApiError && e.status === 409) setConflict(e.message)
      setStatus('error')
      setMessage(e instanceof ApiError && e.status === 409 ? 'Target belum tersimpan.' : `Gagal menyimpan. ${messageOf(e)}`)
    }
  }

  const copy = async () => {
    const from = previousMonth(month)
    setCopying(true)
    setCopyInfo(null)
    try {
      const previous = await api.getBottleTargets(from)
      const r = fillFromPrevious(draft, previous.outlets)
      if (r.filled === 0) setCopyInfo(`Tidak ada yang bisa disalin dari ${monthLabel(from)}.`)
      else {
        setDraft(r.draft)
        setCopyInfo(`${r.filled} outlet terisi. Periksa lalu simpan.`)
      }
    } catch (e) {
      setCopyInfo(`Gagal membaca ${monthLabel(from)}. Tidak ada yang diubah. ${messageOf(e)}`)
    } finally {
      setCopying(false)
    }
  }

  const row = draft.find((r) => r.outletId === overridesFor) ?? null
  return (
    <TargetEditorView
      month={month}
      monthOptions={monthOptions(thisMonth, month)}
      state={load.state}
      loadError={load.state === 'error' ? load.error : null}
      rows={draft}
      errors={errors}
      lastEdit={lastEditText(saved)}
      changed={changed.map((r) => r.outletName)}
      status={status}
      message={message}
      blockedReason={blockedReason}
      conflict={conflict}
      copyInfo={copyInfo}
      copying={copying}
      onMonth={(m) => void changeMonth(m)}
      onValue={(id, g, t) => setDraft((d) => withValue(d, id, g, t))}
      onOpenOverrides={setOverridesFor}
      onCopy={() => void copy()}
      onSave={() => void save()}
      onDiscard={() => setDraft(toDraft(saved))}
      onReload={() => void reload()}
      onRetry={() => setAttempt((n) => n + 1)}
      onBack={onBack}
      dialog={<OverridesDialog row={row} month={month} onChange={(id, o) => setDraft((d) => withOverrides(d, id, o))} onClose={() => setOverridesFor(null)} />}
    />
  )
}
