import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { components, ReceiptTemplate } from '@mandalika/api'
import { api } from '../../../api'
import { routeById } from '../../../lib/router/routes'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { Button } from '../../../ui/Button'
import { ConfirmDialog, useConfirm } from '../../../ui/ConfirmDialog'
import { designerReducer, type DesignerState } from './designerReducer'
import { AssignOutletsDialog, NameDialog } from './Dialogs'
import { TestPrintDialog } from './TestPrintDialog'
import {
  STALE_SAVE_COPY, inUseCopy, needsVirtualStandar, saveDesign, standarOutletIds, unusableTemplateIds,
} from './receiptTemplates'
import { StrukView, type Notice } from './StrukView'
import { VIRTUAL_KEY } from './TemplateBar'
import { useReceiptTemplates } from './useReceiptTemplates'

type ReceiptSettings = components['schemas']['ReceiptSettings']

// A move inside Pengaturan › Struk is not a leave; moving to another tab or screen is (the draft would be lost).
/** Unsaved-changes scope of the Struk tab (shared by the editors on it). */
export const STRUK_SCOPE = [routeById('settings')?.path ?? 'pengaturan', 'struk'] as const

type Dialog = null | 'new' | 'duplicate' | 'rename' | 'delete' | 'assign' | 'test'
type Pending = null | { run: () => void }

const initState = (settings: ReceiptSettings): DesignerState =>
  designerReducer({} as DesignerState, { type: 'loadVirtualStandar', settings })

/** Pengaturan › Struk: the receipt designer. Standar is the saved default template, or one built from the
 *  receipt settings until someone saves it. */
export function StrukSection({ receiptSettings, brandLogoUrl, onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void; receiptSettings: ReceiptSettings; brandLogoUrl?: string }) {
  const data = useReceiptTemplates()
  const { templates, outlets, loaded, loadError, reload } = data
  const [state, dispatch] = useReducer(designerReducer, receiptSettings, initState)
  useEffect(() => { onDirtyChange?.(state.dirty) }, [state.dirty, onDirtyChange])
  const [deleting, setDeleting] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [pending, setPending] = useState<Pending>(null)
  const confirm = useConfirm()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [saving, setSaving] = useState(false)
  const [assignSaving, setAssignSaving] = useState(false)
  const [assignError, setAssignError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const opened = useRef(false)

  const showVirtualStandar = needsVirtualStandar(templates)
  const unusable = unusableTemplateIds(templates)

  const openDefault = useCallback((list: readonly ReceiptTemplate[]) => {
    const def = list.find((t) => t.isDefault)
    if (def) dispatch({ type: 'load', template: def })
    else dispatch({ type: 'loadVirtualStandar', settings: receiptSettings })
  }, [receiptSettings])

  // Once the list arrives, open the saved Standar (or keep the virtual one).
  useEffect(() => {
    if (!loaded || opened.current) return
    opened.current = true
    openDefault(templates)
  }, [loaded, templates, openDefault])

  // The print panel can be hidden while its draft is still dirty. Ask outside that panel.
  const askLeave = useCallback(async () => (await confirm({
    title: 'Buang perubahan desain struk?',
    consequence: 'Desain struk belum disimpan. Kalau ditinggalkan, perubahan ini hilang.',
    confirmLabel: 'Buang & lanjut', cancelLabel: 'Tetap di sini', tone: 'danger',
  })).confirmed, [confirm])
  useUnsavedChanges(state.dirty, askLeave, STRUK_SCOPE)

  /** Runs `go` now, or after the admin agrees to drop the unsaved edits. */
  const guarded = (go: () => void) => (state.dirty ? setPending({ run: go }) : go())

  const selectedKey = state.templateId ?? (state.isDefault ? VIRTUAL_KEY : '__new__')
  const stored = templates.find((t) => t.id === state.templateId)
  const usedBy = state.templateId === null
    ? (state.isDefault ? standarOutletIds(templates, outlets.map((o) => o.id)).length : null)
    : (stored?.outletIds.length ?? 0)

  const onSelect = (key: string) => guarded(() => {
    setAddOpen(false)
    setNotice(null)
    if (key === VIRTUAL_KEY) dispatch({ type: 'loadVirtualStandar', settings: receiptSettings })
    else {
      const t = templates.find((x) => x.id === key)
      if (t) dispatch({ type: 'load', template: t })
    }
  })

  const onSave = async () => {
    if (saving) return
    setSaving(true)
    setAddOpen(false)
    setNotice(null)
    const result = await saveDesign(api, state)
    if (result.kind === 'ok') {
      await reload()
      dispatch({ type: 'load', template: result.template })
      setNotice({ tone: 'ok', text: 'Template tersimpan. Tablet mengambilnya saat sinkron berikutnya.' })
    } else if (result.kind === 'stale') {
      // Keep the draft; the list is refreshed so "Muat ulang" shows the server copy.
      await reload()
      setNotice({ tone: 'error', text: STALE_SAVE_COPY, reload: true })
    } else {
      setNotice({ tone: 'error', text: result.message })
    }
    setSaving(false)
  }

  const onReloadServerCopy = async () => {
    setSaving(true)
    const list = await reload()
    setSaving(false)
    if (list === null) {
      setNotice({ tone: 'error', text: 'Gagal memuat ulang template. Coba lagi.', reload: true })
      return
    }
    setNotice(null)
    const mine = list.find((t) => t.id === state.templateId)
    if (mine) dispatch({ type: 'load', template: mine })
    else openDefault(list)
  }

  const onDelete = async () => {
    const t = stored
    if (!t || deleting || t.isDefault || t.outletIds.length > 0) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.deleteReceiptTemplate(t.id)
    } catch (e: unknown) {
      setDeleting(false)
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus template.')
      return
    }
    const list = await reload()
    setDialog(null)
    setDeleting(false)
    setNotice({ tone: 'ok', text: 'Template dihapus.' })
    openDefault(list ?? templates.filter((x) => x.id !== t.id))
  }

  const onAssign = async (outletIds: string[]) => {
    setAssignSaving(true)
    setAssignError(null)
    try {
      await api.assignReceiptTemplate(state.isDefault || state.templateId === null ? { outletIds } : { templateId: state.templateId, outletIds })
      await reload()
      setNotice({ tone: 'ok', text: 'Penugasan outlet disimpan.' })
      setDialog(null)
    } catch (e: unknown) {
      setAssignError(e instanceof Error ? e.message : 'Gagal menyimpan outlet.')
    } finally {
      setAssignSaving(false)
    }
  }

  if (!loaded) {
    return loadError
      ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
          Gagal memuat template struk. <Button variant="secondary" onClick={() => void reload()}>Coba lagi</Button>
        </div>
      : <p className="text-sm text-ink-700">Memuat template struk…</p>
  }

  const assignedNow = state.templateId === null ? standarOutletIds(templates, outlets.map((o) => o.id)) : (stored?.outletIds ?? [])
  const deleteBlockedBy = stored && stored.outletIds.length > 0 ? stored.outletIds.length : 0

  return (
    <>
      <StrukView
        state={state}
        dispatch={action => {
          if (action.type !== 'select' && !notice?.reload) setNotice(null)
          dispatch(action)
        }}
        templates={templates}
        showVirtualStandar={showVirtualStandar}
        unusable={unusable}
        selectedKey={selectedKey}
        usedBy={usedBy}
        onDiscard={() => guarded(() => {
          if (stored) dispatch({ type: 'load', template: stored })
          else openDefault(templates)
          setNotice(null)
          setAddOpen(false)
        })}
        notice={notice}
        saving={saving}
        refreshFailed={!!loadError}
        onRetry={() => void reload()}
        addOpen={addOpen}
        onToggleAdd={() => setAddOpen((v) => !v)}
        onSelect={onSelect}
        onNew={() => setDialog('new')}
        onDuplicate={() => setDialog('duplicate')}
        onRename={() => setDialog('rename')}
        onDelete={() => { setDeleteError(null); setDialog('delete') }}
        onAssign={() => { setAssignError(null); setDialog('assign') }}
        onSave={() => void onSave()}
        onTestPrint={() => setDialog('test')}
        brandLogoUrl={brandLogoUrl}
        onReload={() => guarded(() => void onReloadServerCopy())}
      />

      <NameDialog
        open={dialog === 'new'} title="Template baru" confirmLabel="Buat" initial=""
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setDialog(null); guarded(() => { dispatch({ type: 'newTemplate', name, paperWidth: state.layout.paperWidth }); setNotice(null) }) }}
      />
      <NameDialog
        open={dialog === 'duplicate'} title="Duplikat template" confirmLabel="Duplikat" initial={`${state.name} (salinan)`.slice(0, 60)}
        onClose={() => setDialog(null)}
        onConfirm={(name) => { dispatch({ type: 'duplicate', name }); setNotice(null); setDialog(null) }}
      />
      <NameDialog
        open={dialog === 'rename'} title="Ganti nama template" confirmLabel="Simpan nama" initial={state.name}
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setNotice(null); dispatch({ type: 'rename', name }); setDialog(null) }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={deleteBlockedBy ? `Template “${stored?.name}” masih dipakai` : `Hapus template “${stored?.name}”?`}
        consequence={deleteBlockedBy > 0 ? inUseCopy(deleteBlockedBy) : 'Template ini dihapus permanen.'}
        busy={deleting}
        confirmLabel={deleteBlockedBy ? 'Atur outlet' : 'Hapus template'}
        tone={deleteBlockedBy ? 'default' : 'danger'}
        error={deleteError}
        onConfirm={() => {
          if (!deleteBlockedBy) return onDelete()
          setAssignError(null)
          setDialog('assign')
        }}
        onCancel={() => setDialog(null)}
      />
      <TestPrintDialog
        open={dialog === 'test'}
        outlets={outlets}
        draftLayout={state.layout}
        api={api}
        onClose={() => setDialog(null)}
      />
      <AssignOutletsDialog
        open={dialog === 'assign'}
        outlets={outlets}
        assigned={assignedNow}
        isStandar={state.templateId === null || state.isDefault}
        saving={assignSaving}
        error={assignError}
        onSave={(ids) => void onAssign(ids)}
        onClose={() => { if (!assignSaving) setDialog(null) }}
      />

      <ConfirmDialog
        open={pending !== null}
        title="Buang perubahan desain struk?"
        consequence="Ada perubahan yang belum disimpan. Kalau dilanjutkan, perubahan ini hilang."
        confirmLabel="Buang perubahan"
        cancelLabel="Tetap di sini"
        tone="danger"
        onConfirm={() => { const p = pending; setPending(null); p?.run() }}
        onCancel={() => setPending(null)}
      />
    </>
  )
}
