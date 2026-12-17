import { useRef, useState, type ChangeEvent } from 'react'
import type { Outlet, Warehouse } from '@mandalika/api'
import { Upload } from 'lucide-react'
import { DEFAULT_TIMEZONE, OUTLET_TIMEZONES, type OutletTimezone } from '../../lib/businessDay'
import { uploadImage, getThumbnailUrl } from '../../lib/uploadImage'
import { useUnsavedChanges } from '../../lib/useUnsavedChanges'
import { ConfirmDialog, useConfirm } from '../../ui/ConfirmDialog'
import { useToast } from '../../ui/Toast'
import { Button } from '../../ui/Button'
import { Input, Textarea, Select } from '../../ui/Field'
import { MessageStrip } from '../../ui/MessageStrip'
import { SlideOver } from '../../ui/SlideOver'
import { isValidOutletCode, outletLeadTimeError, outletOrderPrefix, type OutletFormValues } from './outletBody'
import { OutletGiveawaySection, type GiveawayDraft } from './OutletGiveawaySection'

export interface EditorProps<T> {
  editing: T | null
  onClose: () => void
  onDone: () => void
  stale?: boolean
}

type Props = ((EditorProps<Outlet> & { kind: 'outlet'; companyLead: number }) |
  (EditorProps<Warehouse> & { kind: 'gudang' })) & {
  submit: (form: OutletFormValues) => Promise<void>
}

export function LocationEditor(props: Props) {
  const { editing, kind, onClose, onDone, submit, stale } = props
  const outlet = props.kind === 'outlet' ? props.editing : null
  const initial: OutletFormValues = {
    name: editing?.name ?? '', code: editing?.code ?? '', address: editing?.address ?? '',
    phone: editing?.phone ?? '', isActive: editing?.isActive ?? true, logoUrl: editing?.logoUrl ?? undefined,
    timezone: outlet ? outlet.timezone : DEFAULT_TIMEZONE,
    leadTimeDays: outlet?.leadTimeDays != null ? String(outlet.leadTimeDays) : '',
  }
  const [form, setForm] = useState(initial)
  const [gift, setGift] = useState<GiveawayDraft | null>(null)
  const [task, setTask] = useState<'logo' | 'save' | 'gift' | null>(null)
  const [confirming, setConfirming] = useState(false)
  if (confirming && stale) setConfirming(false)
  const [error, setError] = useState<string | null>(null)
  const [checked, setChecked] = useState({ name: false, code: false })
  const fileInput = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const daysInput = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const ask = useConfirm()
  const toast = useToast()
  const dirty = JSON.stringify(initial) !== JSON.stringify(form) || !!gift
  const busy = !!task
  const mayLeave = async () => !pending.current && !busy && (!dirty || (await ask({
    title: 'Buang perubahan?', consequence: 'Perubahan yang belum disimpan akan hilang.',
    confirmLabel: 'Buang perubahan', cancelLabel: 'Lanjut edit', tone: 'danger',
  })).confirmed)
  useUnsavedChanges(dirty || busy, mayLeave)
  const close = async () => { if (await mayLeave()) onClose() }
  const nameError = !form.name.trim() ? 'Isi nama ' + kind + '.' : null
  const codeError = kind === 'outlet' && !isValidOutletCode(form.code.trim().toUpperCase())
    ? 'Gunakan 2–20 huruf atau angka. Tanda hubung hanya boleh di tengah.' : null
  const daysError = outletLeadTimeError(form.leadTimeDays)

  const onLogoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || busy || pending.current) return
    pending.current = true
    setTask('logo')
    setError(null)
    try {
      const logoUrl = await uploadImage(file, kind === 'outlet' ? 'mandalika-pos/outlets' : 'mandalika-pos/warehouses')
      setForm(f => ({ ...f, logoUrl }))
    } catch {
      setError('Logo gagal diunggah. Pilih gambar untuk mencoba lagi.')
    } finally {
      pending.current = false
      setTask(null)
      e.target.value = ''
    }
  }

  const save = async () => {
    setConfirming(false)
    if (busy || pending.current || gift || stale) return
    setChecked({ name: true, code: true })
    if (nameError || codeError || daysError) {
      const field = nameError ? nameInput : codeError ? codeInput : daysInput
      field.current?.focus()
      return
    }
    if (outlet?.isActive && !form.isActive && !confirming) {
      setConfirming(true)
      return
    }
    pending.current = true
    setTask('save')
    setError(null)
    try {
      await submit(form)
      toast({ message: form.name.trim() + (editing ? ' diperbarui.' : ' ditambahkan.') })
      onDone()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan ' + kind + '.')
    } finally {
      setTask(null)
      pending.current = false
    }
  }

  return (
    <div className="location-editor">
      <SlideOver open docked dirty={false} onClose={() => void close()} title={(editing ? 'Edit ' : 'Tambah ') + kind}
        footer={<div className="space-y-3">
          {stale && <MessageStrip tone="warning">Data lokasi berubah atau tidak tersedia. Periksa daftar terbaru sebelum mengedit lagi.</MessageStrip>}
          {gift && <MessageStrip tone="info">Simpan atau batalkan perubahan hadiah terlebih dahulu.</MessageStrip>}
          {error && <MessageStrip tone="error">{error}</MessageStrip>}
          <SlideOver.Footer>
            <Button variant="secondary" onClick={close} disabled={busy}>Batal</Button>
            <Button loading={task === 'save'} disabled={busy || !!gift || stale} onClick={save}>{editing ? 'Simpan' : 'Tambah'} {kind}</Button>
          </SlideOver.Footer>
        </div>}
      >
        <fieldset disabled={busy} onFocus={event => {
          if (event.target.matches(':focus-visible')) event.target.scrollIntoView({ block: 'nearest' })
        }}>
          {outlet?.erpSlug && <MessageStrip tone="info">Kode ERP <strong>{outlet.erpCode || '—'}</strong></MessageStrip>}
          {outlet?.setupPending && <MessageStrip tone="warning">Outlet ini dibuat dari ERP. Periksa zona waktu, staf dan struk sebelum mengaktifkan.</MessageStrip>}
          <Input ref={nameInput} label={'Nama ' + kind + ' *'} required type="text" value={form.name}
            error={checked.name && nameError} onBlur={() => setChecked(c => ({ ...c, name: true }))}
            onChange={e => setForm({ ...form, name: e.target.value })} />
          <Input ref={codeInput} label={kind === 'outlet' ? 'Kode outlet *' : 'Kode gudang'} required={kind === 'outlet'}
            maxLength={kind === 'outlet' ? 20 : undefined} value={form.code} placeholder={kind === 'outlet' ? 'Mis. JKT' : 'Mis. GDG-01'}
            error={checked.code && codeError} onBlur={() => setChecked(c => ({ ...c, code: true }))}
            onChange={e => setForm({ ...form, code: kind === 'outlet' ? e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') : e.target.value })}
            hint={kind === 'outlet' && <>Gunakan kode unik sesuai ERP. Contoh nomor transaksi <strong>{outletOrderPrefix(form.code)}-A0042</strong>.</>} />
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} />
            {kind === 'outlet' ? 'Outlet aktif' : 'Gudang aktif'}
          </label>
          {props.kind === 'outlet' && (
            <section className="space-y-4">
              <h3>Operasional</h3>
              <Select label="Zona waktu" value={form.timezone ?? DEFAULT_TIMEZONE}
                onChange={e => setForm({ ...form, timezone: e.target.value as OutletTimezone })}
                hint="Menentukan hari bisnis penjualan baru. Hari bisnis transaksi lama tetap sama.">
                {OUTLET_TIMEZONES.map(z => <option key={z.value} value={z.value}>{z.label} ({z.value})</option>)}
              </Select>
              <Input ref={daysInput} label="Lead time (hari)" inputMode="numeric" value={form.leadTimeDays}
                error={daysError} placeholder={String(props.companyLead)}
                hint={'Waktu pengiriman untuk saran stok. Kosongkan untuk mengikuti perusahaan (' + props.companyLead + ' hari).'}
                onChange={e => setForm({ ...form, leadTimeDays: e.target.value })} />
            </section>
          )}
          <section className="space-y-4">
            <div>
              <h3>Surat jalan dan tanda terima</h3>
              <p className="mt-1 text-ink-700">Alamat, telepon, dan logo ini tampil pada dokumen.</p>
            </div>
            <Textarea label="Alamat" value={form.address} rows={2} onChange={e => setForm({ ...form, address: e.target.value })} />
            <Input label="Nomor telepon" type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
            <div>
              <div className="flex flex-wrap items-center gap-3">
                {form.logoUrl && <img src={getThumbnailUrl(form.logoUrl, 64)} alt={'Logo ' + kind} className="size-14 object-contain" />}
                <input ref={fileInput} type="file" accept="image/*" aria-label={'Unggah logo ' + kind} className="hidden" onChange={onLogoFile} />
                <Button variant="secondary" icon={<Upload size={16} />} loading={task === 'logo'} onClick={() => fileInput.current?.click()}>
                  {form.logoUrl ? 'Ganti logo' : 'Unggah logo'}
                </Button>
                {form.logoUrl && <Button variant="ghost" onClick={() => setForm({ ...form, logoUrl: undefined })}>Hapus logo</Button>}
              </div>
              <p className="mt-2 text-ink-700">Kosongkan untuk menggunakan logo merek.</p>
            </div>
          </section>
          {outlet && <OutletGiveawaySection outletId={outlet.id} draft={gift} setDraft={setGift}
            busy={task === 'gift'} setBusy={saving => setTask(saving ? 'gift' : null)} />}
        </fieldset>
      </SlideOver>
      <ConfirmDialog open={confirming && !stale} title={'Nonaktifkan outlet ' + outlet?.name + '?'} tone="danger"
        consequence="Outlet hilang dari pilihan kasir dan lokasi stok. Riwayat tetap tersimpan."
        confirmLabel="Simpan dan nonaktifkan" onConfirm={save} onCancel={() => setConfirming(false)} />
    </div>
  )
}
