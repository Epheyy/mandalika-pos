import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type BottleTargetMonth } from '@mandalika/api'
import { api } from '../../../api'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { useConfirm } from '../../../ui/ConfirmDialog'
import type { SaveBarStatus } from '../../../ui/SaveBar'
import { OverridesDialog } from './OverridesDialog'
import { TargetEditorView } from './TargetEditorView'
import { previousMonth } from './weeklyAchievement'
import {
  applyCopyResult,
  discardAction,
  applySaveResult,
  changedRows,
  clearedRows,
  dirtyItems,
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
const isConflict = (e: unknown): boolean => e instanceof ApiError && e.status === 409

/**
 * Atur target. The draft is the user's own copy of the month: nothing a refetch brings (there is no polling here) or
 * a failed save replaces it. While a save or a copy runs the grid is off, and its answer is applied only if the editor
 * is still on that month and has not been reset since (the token), against the draft as it is by then.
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
  const [waitingToLeave, setWaitingToLeave] = useState(false)

  // What an answer is checked against when it arrives: the month and draft now, and the reset counter.
  const now = useRef({ month, token: 0, draft })
  const inFlight = useRef<Promise<boolean> | null>(null)
  useEffect(() => {
    now.current = { ...now.current, month, draft }
  })

  useEffect(() => {
    let live = true
    now.current.token += 1
    setLoad({ state: 'loading' })
    setDraft([])
    setStatus('idle')
    setMessage(undefined)
    setConflict(null)
    setCopyInfo(null)
    setCopying(false)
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
      now.current.token += 1
    }
  }, [month, attempt])

  const saved = load.state === 'ready' ? load.saved.outlets : []
  const changed = changedRows(saved, draft)
  const dirty = changed.length > 0
  const saving = status === 'saving'
  const busy = saving || copying
  const errors = Object.fromEntries(draft.flatMap((r) => { const e = rowError(r, month); return e ? [[r.outletId, e] as const] : [] }))
  const bad = draft.filter((r) => errors[r.outletId])
  let blockedReason: string | null = null
  if (conflict) blockedReason = conflict
  else if (bad.length > 0) blockedReason = `Perbaiki ${bad.length} baris dulu: ${names(bad)}.`

  const askDiscard = useCallback(
    async (title = 'Buang perubahan target?', confirmLabel = 'Buang perubahan') =>
      (await confirm({ title, consequence: 'Target yang diubah belum disimpan. Kalau dilanjutkan, perubahan ini hilang.', confirmLabel, cancelLabel: 'Lanjut edit', tone: 'danger' })).confirmed,
    [confirm],
  )
  // A save on its way counts as unsaved work: leaving waits for it, and only a failed one asks.
  const askLeave = async (): Promise<boolean> => {
    const running = inFlight.current
    if (running) {
      setWaitingToLeave(true)
      const stored = await running
      setWaitingToLeave(false)
      if (stored) return true
    }
    return askDiscard()
  }
  useUnsavedChanges(dirty || saving, askLeave)

  const changeMonth = async (next: string) => {
    if (next === month) return
    if (dirty && !(await askDiscard())) return
    setMonth(next)
  }

  const reload = async () => {
    if (dirty && !(await askDiscard('Muat ulang dan buang perubahan?', 'Muat ulang'))) return
    setAttempt((n) => n + 1)
  }

  /** Resolves true when the draft was stored. */
  const doSave = async (): Promise<boolean> => {
    const cleared = clearedRows(saved, draft)
    if (cleared.length > 0) {
      const ok = await confirm({
        title: `Hapus target ${cleared.length} outlet?`,
        consequence: `Target ${names(cleared)} akan dihapus dan outlet kembali "belum diatur".`,
        confirmLabel: 'Hapus dan simpan',
        cancelLabel: 'Batal',
        tone: 'danger',
      })
      if (!ok.confirmed) return false
    }
    const req = { month, token: now.current.token }
    setStatus('saving')
    setMessage(undefined)
    let result: Parameters<typeof applySaveResult>[2]
    try {
      result = { kind: 'ok', fresh: await api.saveBottleTargets({ month, items: dirtyItems(saved, draft) }) }
    } catch (e) {
      result = isConflict(e) ? { kind: 'conflict', message: messageOf(e) } : { kind: 'error', message: `Gagal menyimpan. ${messageOf(e)}` }
    }
    const out = applySaveResult(now.current, req, result)
    if (out.kind === 'ignored') return false
    if (out.kind === 'saved') {
      setLoad({ state: 'ready', saved: { month, outlets: out.saved } })
      setDraft(out.draft)
      setCopyInfo(null)
      setConflict(null)
      setStatus('saved')
      setMessage('Target disimpan.')
      return true
    }
    // The draft stays as it is; on a conflict nothing of this save was stored.
    if (out.kind === 'conflict') {
      setConflict(out.message)
      setStatus('idle')
    } else {
      setStatus('error')
      setMessage(out.message)
    }
    return false
  }
  const save = () => {
    const p = doSave()
    inFlight.current = p
    void p.finally(() => {
      if (inFlight.current === p) inFlight.current = null
    })
  }

  const copy = async () => {
    const from = previousMonth(month)
    const req = { month, token: now.current.token }
    setCopying(true)
    setCopyInfo(null)
    let result: Parameters<typeof applyCopyResult>[2]
    try {
      result = { kind: 'ok', previous: (await api.getBottleTargets(from)).outlets }
    } catch (e) {
      result = { kind: 'error', message: `Gagal membaca ${monthLabel(from)}. Tidak ada yang diubah. ${messageOf(e)}` }
    }
    const out = applyCopyResult(now.current, req, result)
    if (out.kind === 'ignored') return
    setCopying(false)
    if (out.kind === 'filled') {
      setDraft(out.draft)
      setCopyInfo(`${out.filled} outlet terisi. Periksa lalu simpan.`)
    } else {
      setCopyInfo(out.kind === 'none' ? `Tidak ada yang bisa disalin dari ${monthLabel(from)}.` : out.message)
    }
  }

  const discard = () => {
    if (discardAction(conflict) === 'reload') return setAttempt((n) => n + 1)
    setDraft(toDraft(saved))
    setCopyInfo(null)
    setStatus('idle')
    setMessage(undefined)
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
      busy={busy}
      waitingToLeave={waitingToLeave}
      onMonth={(m) => void changeMonth(m)}
      onValue={(id, g, t) => setDraft((d) => withValue(d, id, g, t))}
      onOpenOverrides={setOverridesFor}
      onCopy={() => void copy()}
      onSave={save}
      onDiscard={discard}
      onReload={() => void reload()}
      onRetry={() => setAttempt((n) => n + 1)}
      onBack={onBack}
      dialog={<OverridesDialog row={row} month={month} onChange={(id, o) => setDraft((d) => withOverrides(d, id, o))} onClose={() => setOverridesFor(null)} />}
    />
  )
}
