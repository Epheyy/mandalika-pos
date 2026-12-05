import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { PosLayout } from '@mandalika/api'
import { api } from '../../../api'
import { routeById } from '../../../lib/router/routes'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { ConfirmDialog } from '../../../ui/ConfirmDialog'
import { AssignOutletsDialog, NameDialog } from '../struk/Dialogs'
import type { Notice } from '../struk/StrukView'
import {
  STALE_LAYOUT_COPY, VIRTUAL_STANDAR_KEY, editorReducer, inUseLayoutCopy, needsVirtualStandar, saveLayout, standarOutletIds,
  type EditorAction, type EditorState,
} from './layoutEditor'
import { TataLetakView } from './TataLetakView'
import { usePosLayouts } from './usePosLayouts'

// A move inside Pengaturan › Tata Letak Kasir is not a leave; moving to another tab or screen is.
/** Unsaved-changes scope of the Tata Letak Kasir tab. */
export const TATA_LETAK_SCOPE = [routeById('settings')?.path ?? 'pengaturan', 'tata-letak'] as const

type Dialog = null | 'new' | 'duplicate' | 'rename' | 'delete' | 'assign'
type Pending = null | { run: () => void }

const NEW_KEY = '__new__'
const NO_OUTLETS: readonly string[] = []

const initState = (): EditorState => editorReducer({} as EditorState, { type: 'loadVirtualStandar' })

/** Pengaturan › Tata Letak Kasir. Standar is the saved default layout, or a virtual one until someone saves it. */
export function TataLetakSection() {
  const { layouts, outlets, catalog, loaded, loadError, reload } = usePosLayouts()
  const [state, dispatch] = useReducer(editorReducer, undefined, initState)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [leaveAsk, setLeaveAsk] = useState<((leave: boolean) => void) | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [saving, setSaving] = useState(false)
  const [assignSaving, setAssignSaving] = useState(false)
  const [assignError, setAssignError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [productSearch, setProductSearch] = useState('')
  const [pickedProductId, setPickedProductId] = useState('')
  const [pickedVariantId, setPickedVariantId] = useState('')
  const opened = useRef(false)

  const showVirtualStandar = needsVirtualStandar(layouts)

  const openDefault = useCallback((list: readonly PosLayout[]) => {
    const def = list.find((l) => l.isDefault)
    dispatch(def ? { type: 'load', layout: def } : { type: 'loadVirtualStandar' })
  }, [])

  // Once the list arrives, open the saved Standar (or keep the virtual one).
  useEffect(() => {
    if (!loaded || opened.current) return
    opened.current = true
    openDefault(layouts)
  }, [loaded, layouts, openDefault])

  const askLeave = useCallback(() => new Promise<boolean>((resolve) => setLeaveAsk(() => resolve)), [])
  useUnsavedChanges(state.dirty, askLeave, TATA_LETAK_SCOPE)
  const answerLeave = (leave: boolean) => {
    leaveAsk?.(leave)
    setLeaveAsk(null)
  }

  /** Runs `go` now, or after the admin agrees to drop the unsaved edits. */
  const guarded = (go: () => void) => (state.dirty ? setPending({ run: go }) : go())

  const stored = layouts.find((l) => l.id === state.layoutId)
  const isStandar = state.layoutId === null || state.isDefault
  const selectedKey = state.layoutId ?? (state.isDefault ? VIRTUAL_STANDAR_KEY : NEW_KEY)
  const outletIds = outlets.map((o) => o.id)
  const virtualOutlets = state.layoutId === null && state.isDefault ? standarOutletIds(layouts, outletIds) : NO_OUTLETS
  const usedBy = state.layoutId === null ? (state.isDefault ? virtualOutlets.length : null) : (stored?.outletIds.length ?? 0)
  const assignedNow = state.layoutId === null ? virtualOutlets : (stored?.outletIds ?? NO_OUTLETS)

  const onSelect = (key: string) => guarded(() => {
    setNotice(null)
    if (key === VIRTUAL_STANDAR_KEY) dispatch({ type: 'loadVirtualStandar' })
    else {
      const l = layouts.find((x) => x.id === key)
      if (l) dispatch({ type: 'load', layout: l })
    }
  })

  const onPickProduct = (id: string) => {
    setPickedProductId(id)
    setPickedVariantId('')
  }
  const onEdit = (a: EditorAction) => {
    dispatch(a)
    if (a.type === 'addQuickButton') setPickedVariantId('')
  }

  const onSave = async () => {
    setSaving(true)
    setNotice(null)
    const result = await saveLayout(api, state, catalog)
    setSaving(false)
    if (result.kind === 'ok') {
      await reload()
      dispatch({ type: 'load', layout: result.layout })
      setNotice({ tone: 'ok', text: 'Tata letak tersimpan. Tablet mengambilnya saat sinkron berikutnya.' })
    } else if (result.kind === 'stale') {
      // Keep the draft; the list is refreshed so "Muat ulang" shows the server copy.
      await reload()
      setNotice({ tone: 'error', text: STALE_LAYOUT_COPY, reload: true })
    } else {
      setNotice({ tone: 'error', text: result.message })
    }
  }

  const onReloadServerCopy = async () => {
    const list = await reload()
    if (list === null) {
      setNotice({ tone: 'error', text: 'Gagal memuat ulang tata letak. Coba lagi.', reload: true })
      return
    }
    setNotice(null)
    const mine = list.find((l) => l.id === state.layoutId)
    if (mine) dispatch({ type: 'load', layout: mine })
    else openDefault(list)
  }

  const onDelete = async () => {
    const l = stored
    if (!l) return
    setDeleteError(null)
    try {
      await api.deletePosLayout(l.id)
    } catch (e: unknown) {
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus tata letak.')
      return
    }
    const list = await reload()
    setDialog(null)
    openDefault(list ?? layouts.filter((x) => x.id !== l.id))
  }

  const onAssign = async (ids: string[]) => {
    setAssignSaving(true)
    setAssignError(null)
    try {
      await api.assignPosLayout(isStandar ? { outletIds: ids } : { layoutId: state.layoutId as string, outletIds: ids })
      await reload()
      setDialog(null)
    } catch (e: unknown) {
      setAssignError(e instanceof Error ? e.message : 'Gagal menyimpan outlet.')
    } finally {
      setAssignSaving(false)
    }
  }

  if (!loaded) {
    return loadError
      ? <p role="alert" className="text-sm font-bold text-danger">Gagal memuat tata letak kasir: {loadError}</p>
      : <p className="text-sm text-ink-700">Memuat tata letak kasir…</p>
  }

  const deleteBlockedBy = stored && stored.outletIds.length > 0 ? stored.outletIds.length : 0

  return (
    <>
      {loadError && <p role="alert" className="mb-3 text-sm font-bold text-danger">Gagal menyegarkan data: {loadError}</p>}
      <TataLetakView
        state={state}
        dispatch={onEdit}
        layouts={layouts}
        outlets={outlets}
        catalog={catalog}
        showVirtualStandar={showVirtualStandar}
        selectedKey={selectedKey}
        usedBy={usedBy}
        notice={notice}
        saving={saving}
        productSearch={productSearch}
        onProductSearch={setProductSearch}
        pickedProductId={pickedProductId}
        pickedVariantId={pickedVariantId}
        onPickProduct={onPickProduct}
        onPickVariant={setPickedVariantId}
        onSelect={onSelect}
        onNew={() => setDialog('new')}
        onDuplicate={() => setDialog('duplicate')}
        onRename={() => setDialog('rename')}
        onDelete={() => { setDeleteError(null); setDialog('delete') }}
        onAssign={() => { setAssignError(null); setDialog('assign') }}
        onSave={() => void onSave()}
        onReload={() => void onReloadServerCopy()}
      />

      <NameDialog
        open={dialog === 'new'} title="Tata letak baru" confirmLabel="Buat" initial="" noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setDialog(null); guarded(() => { dispatch({ type: 'newLayout', name }); setNotice(null) }) }}
      />
      <NameDialog
        open={dialog === 'duplicate'} title="Duplikat tata letak" confirmLabel="Duplikat" initial={`${state.name} (salinan)`.slice(0, 60)} noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { dispatch({ type: 'duplicate', name }); setNotice(null); setDialog(null) }}
      />
      <NameDialog
        open={dialog === 'rename'} title="Ganti nama tata letak" confirmLabel="Simpan nama" initial={state.name} noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { dispatch({ type: 'rename', name }); setDialog(null) }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Hapus tata letak "${state.name}"?`}
        consequence={deleteBlockedBy > 0 ? inUseLayoutCopy(deleteBlockedBy) : 'Tata letak ini dihapus permanen.'}
        confirmLabel="Hapus tata letak"
        tone="danger"
        error={deleteError}
        onConfirm={() => (deleteBlockedBy > 0 ? setDialog(null) : onDelete())}
        onCancel={() => setDialog(null)}
      />
      <AssignOutletsDialog
        open={dialog === 'assign'}
        outlets={outlets}
        assigned={assignedNow}
        isStandar={isStandar}
        noun="tata letak"
        saving={assignSaving}
        error={assignError}
        onSave={(ids) => void onAssign(ids)}
        onClose={() => setDialog(null)}
      />

      <ConfirmDialog
        open={pending !== null}
        title="Buang perubahan tata letak?"
        consequence="Ada perubahan yang belum disimpan. Kalau dilanjutkan, perubahan ini hilang."
        confirmLabel="Buang perubahan"
        cancelLabel="Tetap di sini"
        tone="danger"
        onConfirm={() => { const p = pending; setPending(null); p?.run() }}
        onCancel={() => setPending(null)}
      />
      <ConfirmDialog
        open={leaveAsk !== null}
        title="Buang perubahan tata letak?"
        consequence="Tata letak belum disimpan. Kalau ditinggalkan, perubahan ini hilang."
        confirmLabel="Buang & lanjut"
        cancelLabel="Tetap di sini"
        tone="danger"
        onConfirm={() => answerLeave(true)}
        onCancel={() => answerLeave(false)}
      />
    </>
  )
}
