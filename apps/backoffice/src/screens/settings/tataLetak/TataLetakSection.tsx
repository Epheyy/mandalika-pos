import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { PosLayout } from '@mandalika/api'
import { api } from '../../../api'
import { routeById } from '../../../lib/router/routes'
import { useUnsavedChanges } from '../../../lib/useUnsavedChanges'
import { Button } from '../../../ui/Button'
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
  const [deleting, setDeleting] = useState(false)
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
  // A freshly named layout has no config edits yet, but leaving would still lose its name.
  const unsaved = state.dirty || (state.layoutId === null && !state.isDefault)
  useUnsavedChanges(unsaved, askLeave, TATA_LETAK_SCOPE)
  const answerLeave = (leave: boolean) => {
    leaveAsk?.(leave)
    setLeaveAsk(null)
  }

  /** Runs `go` now, or after the admin agrees to drop the unsaved edits. */
  const guarded = (go: () => void) => (unsaved ? setPending({ run: go }) : go())

  const stored = layouts.find((l) => l.id === state.layoutId)
  const isStandar = state.layoutId === null || state.isDefault
  const selectedKey = state.layoutId ?? (state.isDefault ? VIRTUAL_STANDAR_KEY : NEW_KEY)
  const outletIds = outlets.map((o) => o.id)
  const virtualOutlets = state.layoutId === null && state.isDefault ? standarOutletIds(layouts, outletIds) : NO_OUTLETS
  const usedBy = state.layoutId === null ? (state.isDefault ? virtualOutlets.length : null) : (stored?.outletIds.length ?? 0)
  const assignedNow = state.layoutId === null ? virtualOutlets : (stored?.outletIds ?? NO_OUTLETS)

  const resetPicker = () => {
    setProductSearch('')
    setPickedProductId('')
    setPickedVariantId('')
  }
  const discard = () => guarded(() => {
    if (stored) dispatch({ type: 'load', layout: stored })
    else openDefault(layouts)
    resetPicker()
    setNotice(null)
  })

  const onSelect = (key: string) => guarded(() => {
    resetPicker()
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
    if (!notice?.reload) setNotice(null)
    dispatch(a)
    if (a.type === 'addQuickButton') setPickedVariantId('')
  }

  const onSave = async () => {
    if (saving) return
    setSaving(true)
    setNotice(null)
    const result = await saveLayout(api, state, catalog)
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
    setSaving(false)
  }

  const onReloadServerCopy = async () => {
    setSaving(true)
    const list = await reload()
    setSaving(false)
    if (list === null) {
      setNotice({ tone: 'error', text: 'Gagal memuat ulang tata letak. Coba lagi.', reload: true })
      return
    }
    setNotice(null)
    resetPicker()
    const mine = list.find((l) => l.id === state.layoutId)
    if (mine) dispatch({ type: 'load', layout: mine })
    else openDefault(list)
  }

  const onDelete = async () => {
    const l = stored
    if (!l || deleting || l.isDefault || l.outletIds.length) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.deletePosLayout(l.id)
    } catch (e: unknown) {
      setDeleting(false)
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus tata letak.')
      return
    }
    const list = await reload()
    setDialog(null)
    resetPicker()
    setDeleting(false)
    setNotice({ tone: 'ok', text: 'Tata letak dihapus.' })
    openDefault(list ?? layouts.filter((x) => x.id !== l.id))
  }

  const onAssign = async (ids: string[]) => {
    if (assignSaving || usedBy === null) return
    setAssignSaving(true)
    setAssignError(null)
    try {
      await api.assignPosLayout(isStandar ? { outletIds: ids } : { layoutId: state.layoutId as string, outletIds: ids })
      await reload()
      setNotice({ tone: 'ok', text: 'Penugasan outlet disimpan.' })
      setDialog(null)
    } catch (e: unknown) {
      setAssignError(e instanceof Error ? e.message : 'Gagal menyimpan outlet.')
    } finally {
      setAssignSaving(false)
    }
  }

  const retry = (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
      {loaded ? 'Daftar tata letak dan outlet belum diperbarui.' : 'Gagal memuat tata letak kasir.'}
      <Button variant="secondary" onClick={() => void reload()}>Coba lagi</Button>
    </div>
  )
  if (!loaded) return loadError ? retry : <p role="status">Memuat tata letak kasir…</p>
  const deleteBlockedBy = stored?.outletIds.length ?? 0

  return (
    <div className="layout-page">
      {loadError && retry}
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
        onReload={() => guarded(() => void onReloadServerCopy())}
        unavailable={!!loadError || (!!state.layoutId && !stored)}
        onDiscard={discard}
      />

      <NameDialog
        open={dialog === 'new'} title="Tata letak baru" confirmLabel="Buat" initial="" noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setDialog(null); guarded(() => { resetPicker(); dispatch({ type: 'newLayout', name }); setNotice(null) }) }}
      />
      <NameDialog
        open={dialog === 'duplicate'} title="Duplikat tata letak" confirmLabel="Duplikat" initial={`${state.name} (salinan)`.slice(0, 60)} noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { resetPicker(); dispatch({ type: 'duplicate', name }); setNotice(null); setDialog(null) }}
      />
      <NameDialog
        open={dialog === 'rename'} title="Ganti nama tata letak" confirmLabel="Simpan nama" initial={state.name} noun="tata letak"
        onClose={() => setDialog(null)}
        onConfirm={(name) => { setNotice(null); dispatch({ type: 'rename', name }); setDialog(null) }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={deleteBlockedBy ? `Tata letak “${stored?.name}” masih dipakai` : `Hapus tata letak “${stored?.name}”?`}
        consequence={deleteBlockedBy > 0 ? inUseLayoutCopy(deleteBlockedBy) : 'Tata letak ini dihapus permanen.'}
        busy={deleting}
        confirmLabel={deleteBlockedBy ? 'Atur outlet' : 'Hapus tata letak'}
        tone={deleteBlockedBy ? 'default' : 'danger'}
        error={deleteError}
        onConfirm={() => {
          if (!deleteBlockedBy) return onDelete()
          setAssignError(null)
          setDialog('assign')
        }}
        onCancel={() => setDialog(null)}
      />
      <AssignOutletsDialog
        open={dialog === 'assign'}
        outlets={outlets}
        assigned={assignedNow}
        subject={stored?.name ?? 'Standar'}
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
    </div>
  )
}
