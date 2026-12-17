import { Button } from '../../ui/Button'
import { Field, Input } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { CUSTOMER_FIELD_ID, type CustomerForm, type CustomerFormError } from './customerForm'

interface CustomerFormSlideOverProps {
  editing: boolean
  form: CustomerForm
  setForm: (patch: Partial<CustomerForm>) => void
  /** Unsaved changes. Guarded by the screen (one question for x, Escape, Back and the sidebar), not by the panel. */
  dirty: boolean
  busy: boolean
  /** Server-side failure of the last save. */
  err: string | null
  /** Field errors; shown only once a save was attempted. */
  errors: readonly CustomerFormError[]
  /** Name of another customer who already uses this phone, or null. */
  phoneDupeName: string | null
  onSave: () => void
  onClose: () => void
}

export function CustomerFormSlideOver({ editing, form, setForm, dirty, busy, err, errors, phoneDupeName, onSave, onClose }: CustomerFormSlideOverProps) {
  const byField: Record<string, string> = Object.fromEntries(errors.map((e) => [e.fieldId, e.message]))
  return (
    <SlideOver
      open docked
      onClose={onClose}
      dirty={false}
      title={editing ? 'Ubah Pelanggan' : 'Tambah Pelanggan'}
      errorSummary={errors.map((e) => ({ fieldId: e.fieldId, label: e.label }))}
      footer={
        <SlideOver.Footer dirty={dirty}>
          <Button variant="secondary" onClick={onClose}>Batal</Button>
          <Button loading={busy} onClick={onSave}>{busy ? 'Menyimpan...' : 'Simpan Pelanggan'}</Button>
        </SlideOver.Footer>
      }
    >
      <div className="customer-editor space-y-4">
        <h3 className="text-base font-semibold">Informasi kontak</h3>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
        <Input id={CUSTOMER_FIELD_ID.name} label="Nama Lengkap *" type="text" aria-required="true" value={form.name} error={byField[CUSTOMER_FIELD_ID.name]} onChange={(e) => setForm({ name: e.target.value })} />
        <Input id={CUSTOMER_FIELD_ID.phone} label="Nomor Telepon (WhatsApp) *" type="tel" aria-required="true" value={form.phone} error={byField[CUSTOMER_FIELD_ID.phone]} hint="Nomor Indonesia (0812… / +62…) atau internasional (+65…)" onChange={(e) => setForm({ phone: e.target.value })} />
        {phoneDupeName && !byField[CUSTOMER_FIELD_ID.phone] && (
          <p role="status" className="rounded-md bg-warn-bg p-3 text-sm text-warn-strong">Nomor ini sudah dipakai oleh {phoneDupeName}. Jika disimpan, kedua profil masuk antrean Duplikat.</p>
        )}
        <Input id={CUSTOMER_FIELD_ID.email} label="Email (Opsional)" type="email" value={form.email} error={byField[CUSTOMER_FIELD_ID.email]} onChange={(e) => setForm({ email: e.target.value })} />
        <h3 className="border-t border-paper-2 pt-5 text-base font-semibold">Informasi tambahan</h3>
        <div className="grid gap-4 min-[440px]:grid-cols-2">
          <Input label="Ulang Tahun" type="date" value={form.birthday} onChange={(e) => setForm({ birthday: e.target.value })} />
          <Input label="Hari Jadi" type="date" value={form.anniversary} onChange={(e) => setForm({ anniversary: e.target.value })} />
        </div>
        <Field label="Catatan" htmlFor="customer-notes">
          <textarea
            id="customer-notes"
            onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest' })}
            className="w-full rounded-xl border border-paper-2 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-strong/40 focus:border-brand-strong"
            rows={3}
            value={form.notes}
            onChange={(e) => setForm({ notes: e.target.value })}
          />
        </Field>
      </div>
    </SlideOver>
  )
}
