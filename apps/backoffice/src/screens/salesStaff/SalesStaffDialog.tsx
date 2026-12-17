import { useReducer, useState } from 'react'
import type { Outlet, PullUser, SalesStaff, SalesStaffInput } from '@mandalika/api'
import { Button } from '../../ui/Button'
import { useUnsavedChanges } from '../../lib/useUnsavedChanges'
import { Avatar } from '../../ui/Avatar'
import { useConfirm } from '../../ui/ConfirmDialog'
import { MessageStrip } from '../../ui/MessageStrip'
import { OutletChecklist } from '../../ui/OutletChecklist'
import { Input, Select } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { Switch } from '../../ui/Switch'
import {
  NAME_MAX,
  NO_LINK,
  hasSalesStaffErrors,
  initialSalesStaffForm,
  linkOptions,
  releaseSalesStaffInput,
  salesStaffChanged,
  salesStaffFormErrors,
  salesStaffFormReducer,
  toSalesStaffInput,
} from './salesStaffForm'

export const READ_ONLY_NOTE =
  'Sales ini juga bertugas di luar area Anda. Anda hanya dapat mengubah penugasan di outlet yang Anda kelola.'

interface SalesStaffDialogProps {
  /** null = a new person. */
  entry: SalesStaff | null
  /** Outlets the signed-in user covers. */
  outlets: readonly Outlet[]
  /** Accounts that can still be linked (the entry's own account is added here). */
  linkable: readonly PullUser[]
  loadingLinks?: boolean
  linkError?: string | null
  retryLinks?: () => void
  busy: boolean
  /** Server-side failure of the last save. */
  error: string | null
  onSave: (input: SalesStaffInput) => void
  /** "Lepas dari outlet saya": only offered when the caller may not edit the details. */
  onRelease: (input: SalesStaffInput) => void
  onClose: () => void
}

const NAME_ID = 'sales-staff-name'
const LINK_ID = 'sales-staff-link'

export function SalesStaffDialog({
  entry, outlets, linkable, loadingLinks, linkError, retryLinks, busy, error, onSave, onRelease, onClose,
}: SalesStaffDialogProps) {
  const [initial] = useState(() => initialSalesStaffForm(entry, outlets.map(o => o.id)))
  const [form, dispatch] = useReducer(salesStaffFormReducer, initial)
  const [attempted, setAttempted] = useState(false)
  const readOnly = entry !== null && !entry.canEditDetails
  const errors = salesStaffFormErrors(form)
  const options = linkOptions(linkable, entry?.user)
  const dirty = salesStaffChanged(initial, form)
  const ask = useConfirm()
  const mayLeave = async () => !busy && (!dirty || (await ask({
    title: 'Buang perubahan?', consequence: 'Perubahan pada data sales belum disimpan dan akan hilang.',
    tone: 'danger', cancelLabel: 'Lanjut edit', confirmLabel: 'Buang perubahan',
  })).confirmed)
  useUnsavedChanges(dirty || busy, mayLeave)

  const save = async () => {
    setAttempted(true)
    if (hasSalesStaffErrors(errors)) {
      document.getElementById(errors.name ? NAME_ID : 'team-outlets')?.focus()
      return
    }
    if (entry?.active && !form.active && !(await ask({
      title: `Nonaktifkan ${entry.name}?`,
      consequence: 'Kasir tidak dapat memilih sales ini di semua outlet penugasannya.',
      tone: 'danger', confirmLabel: 'Nonaktifkan',
    })).confirmed) return
    onSave(toSalesStaffInput(form))
  }

  const release = async () => {
    if (!entry || !readOnly) return
    const assigned = outlets.filter(o => entry.outletIds.includes(o.id)).map(o => o.name)
    const { confirmed } = await ask({
      title: `Lepas penugasan ${entry.name}?`,
      consequence: `Penugasan di ${assigned.join(', ')} akan dihapus. Penugasan di luar area Anda tetap berlaku.`,
      tone: 'danger', confirmLabel: 'Lepas penugasan', cancelLabel: 'Kembali',
    })
    if (confirmed) onRelease(releaseSalesStaffInput(entry))
  }

  return (
    <SlideOver open docked dirty={dirty && !busy} onClose={onClose} title={readOnly ? 'Atur outlet' : entry ? 'Ubah Sales' : 'Tambah Sales'}
      footer={
        <>
          {error && <MessageStrip tone="error" className="mb-3">{error}</MessageStrip>}
          <SlideOver.Footer>
            <Button variant="secondary" disabled={busy} onClick={async () => { if (await mayLeave()) onClose() }}>Batal</Button>
            <Button loading={busy} disabled={!outlets.length || (readOnly && !dirty)} onClick={() => void save()}>Simpan</Button>
          </SlideOver.Footer>
        </>
      }>
      <fieldset disabled={busy} className="min-w-0 space-y-5" aria-busy={busy}>
        {entry && (
          <div className="flex items-center gap-3 border-b border-paper-2 pb-5">
            <Avatar user={{ displayName: entry.name }} className="size-12 bg-paper-1 text-base text-brand" />
            <div className="min-w-0">
              <p className="font-semibold">{entry.name}</p>
              <p className="text-sm text-ink-500">{entry.user?.displayName ?? 'Belum ditautkan ke akun'}</p>
            </div>
          </div>
        )}
        {readOnly && <MessageStrip tone="info">{READ_ONLY_NOTE}</MessageStrip>}
        <Input id={NAME_ID} label={<>Nama <span aria-hidden="true" className="text-danger">*</span></>}
          autoComplete="off" placeholder="Nama yang tampil di kasir" required value={form.name} disabled={readOnly}
          error={attempted || [...form.name.trim()].length > NAME_MAX ? errors.name : null}
          onChange={e => dispatch({ type: 'SET_NAME', value: e.target.value })} />
        <div className="space-y-2">
          <Select id={LINK_ID} label="Tautkan ke akun" value={form.userId} disabled={readOnly || loadingLinks || !!linkError}
            onChange={e => {
              const id = e.target.value
              dispatch({ type: 'SET_USER', userId: id, displayName: options.find(u => u.id === id)?.displayName })
            }}>
            <option value={NO_LINK}>{loadingLinks ? 'Memuat akun…' : '— Tidak ditautkan —'}</option>
            {options.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}
          </Select>
          {linkError && <MessageStrip tone="warning">Akun gagal dimuat. <Button variant="secondary" onClick={retryLinks}>Coba lagi</Button></MessageStrip>}
        </div>
        <div className="flex items-center justify-between gap-4">
          <div className="text-sm">
            <p className="font-medium">Aktif</p>
            <p className="text-ink-500">{form.active ? 'Dapat dipilih di kasir.' : 'Tidak ditampilkan di kasir.'}</p>
          </div>
          <Switch checked={form.active} label="Aktif" disabled={readOnly} onChange={value => dispatch({ type: 'SET_ACTIVE', value })} />
        </div>
        <section className="space-y-3 border-t border-paper-2 pt-5" id="team-outlets" tabIndex={-1} aria-labelledby="team-outlets-title">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="font-semibold" id="team-outlets-title">Outlet penugasan <span aria-hidden="true" className="text-danger">*</span></h3>
            <span role="status" className="text-sm font-medium text-brand">{form.outletIds.length} dari {outlets.length} dipilih</span>
          </div>
          {attempted && errors.outlets
            ? <p role="alert" className="text-sm text-danger">{errors.outlets}</p>
            : <p className="text-sm text-ink-500">Pilih minimal satu outlet tempat sales bertugas.</p>}
          <OutletChecklist label="Outlet" outlets={outlets} selected={form.outletIds} onToggle={id => dispatch({ type: 'TOGGLE_OUTLET', id })} />
          {readOnly && <Button variant="ghost" className="text-danger" onClick={() => void release()}>Lepas dari outlet saya</Button>}
        </section>
      </fieldset>
    </SlideOver>
  )
}
