import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { Outlet } from '@mandalika/api'
import { Upload, X } from 'lucide-react'
import { api } from '../../api'
import { uploadImage, getThumbnailUrl } from '../../lib/uploadImage'
import { Button } from '../../ui/Button'
import { Input, Textarea, Field, Select } from '../../ui/Field'
import { DEFAULT_TIMEZONE, OUTLET_TIMEZONES, type OutletTimezone } from '../../lib/businessDay'
import { isValidOutletCode, outletFormBody, outletLeadTimeError, outletOrderPrefix, type OutletFormValues } from './outletBody'
import { Modal } from '../../ui/Modal'
import { OutletGiveawaySection } from './OutletGiveawaySection'

const EMPTY_FORM: OutletFormValues = {
  name: '',
  code: '',
  address: '',
  phone: '',
  isActive: true,
  logoUrl: undefined,
  timezone: DEFAULT_TIMEZONE,
  leadTimeDays: '',
}

const FALLBACK_LEAD_TIME = 3

interface Props {
  editing: Outlet | null
  onClose: () => void
  onDone: () => void
}

// Mounted only while open and keyed by the edited outlet at the call site, so
// the form seeds fresh on every open without an adjust-state-on-prop effect.
export function OutletFormModal({ editing, onClose, onDone }: Props) {
  const [form, setForm] = useState<OutletFormValues>(() =>
    editing
      ? {
          name: editing.name,
          code: editing.code || '',
          address: editing.address || '',
          phone: editing.phone || '',
          isActive: editing.isActive,
          logoUrl: editing.logoUrl ?? undefined,
          timezone: editing.timezone,
          leadTimeDays: editing.leadTimeDays != null ? String(editing.leadTimeDays) : '',
        }
      : EMPTY_FORM,
  )
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)
  const logoFileRef = useRef<HTMLInputElement>(null)
  // Company default for the placeholder; a failed read keeps the documented default.
  const [companyLead, setCompanyLead] = useState(FALLBACK_LEAD_TIME)
  useEffect(() => {
    let alive = true
    api
      .getAppSettings()
      .then((s) => {
        if (alive && s.leadTimeDays != null) setCompanyLead(s.leadTimeDays)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const leadErr = outletLeadTimeError(form.leadTimeDays)
  const erpLinked = !!editing?.erpSlug

  const onLogoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setLogoUploading(true)
    try {
      const url = await uploadImage(file, 'mandalika-pos/outlets')
      setForm((f) => ({ ...f, logoUrl: url }))
    } catch {
      setErr('Gagal upload logo.')
    } finally {
      setLogoUploading(false)
      e.target.value = ''
    }
  }

  const save = async () => {
    if (!form.name.trim()) {
      setErr('Nama outlet wajib diisi')
      return
    }
    const code = form.code.trim().toUpperCase()
    if (!isValidOutletCode(code)) {
      setErr('Kode wajib 2–20 huruf/angka/tanda hubung (mis. BSD atau TSM-CBB), sama dengan kode outlet di ERP.')
      return
    }
    if (leadErr) {
      setErr(leadErr)
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const body = outletFormBody(form, code)
      if (editing) {
        await api.updateOutlet(editing.id, body)
      } else {
        await api.createOutlet(body)
      }
      onClose()
      onDone()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan outlet.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Edit Outlet' : 'Tambah Outlet'}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            Batal
          </Button>
          <Button className="flex-1" onClick={save} loading={busy}>
            {busy ? 'Menyimpan...' : editing ? 'Simpan' : 'Tambah'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {erpLinked && (
          <p className="text-xs font-bold text-gold-700">
            Dari ERP · Kode ERP: <span className="font-mono">{editing?.erpCode || '—'}</span>
          </p>
        )}
        {editing?.setupPending && (
          <p className="text-xs font-bold text-gold-700">
            Outlet ini dibuat dari ERP. Periksa zona waktu, staf dan struk sebelum mengaktifkan.
          </p>
        )}
        <Input
          label="Nama Outlet *"
          type="text"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
        />
        <Input
          label="Kode *"
          type="text"
          value={form.code}
          maxLength={20}
          onChange={(e) =>
            setForm((f) => ({
              ...f,
              code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''),
            }))
          }
          placeholder="mis. JKT"
          className="uppercase tracking-widest"
          hint={
            <>
              2–20 huruf/angka/tanda hubung, unik; samakan dengan kode outlet di ERP. Prefix nomor order (4
              huruf/angka pertama):{' '}
              <span className="font-mono">{outletOrderPrefix(form.code)}-A0042</span>
            </>
          }
        />
        <div>
          <Textarea
            label="Alamat"
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            rows={2}
          />
          <p className="text-xs text-gray-500 mt-1">
            Juga digunakan sebagai alamat surat jalan / tanda terima.
          </p>
        </div>
        <div>
          <Input
            label="No. Telepon"
            type="tel"
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          />
          <p className="text-xs text-gray-500 mt-1">Juga muncul di surat jalan / tanda terima.</p>
        </div>
        <div>
          <Select
            label="Zona Waktu"
            value={form.timezone ?? DEFAULT_TIMEZONE}
            onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value as OutletTimezone }))}
          >
            {OUTLET_TIMEZONES.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label} ({z.value})
              </option>
            ))}
          </Select>
          <p className="text-xs text-gray-500 mt-1">
            Menentukan hari bisnis penjualan outlet ini. Mengubah zona waktu tidak mengubah hari bisnis transaksi lama.
          </p>
        </div>
        <div>
          <Input
            label="Lead time (hari)"
            type="number"
            min={1}
            max={60}
            step={1}
            value={form.leadTimeDays}
            placeholder={`Default perusahaan: ${companyLead}`}
            error={leadErr}
            onChange={(e) => setForm((f) => ({ ...f, leadTimeDays: e.target.value }))}
          />
          <p className="text-xs text-gray-500 mt-1">
            Lama restock sampai barang tiba di outlet ini, dipakai Saran stok. Kosongkan untuk pakai default perusahaan.
          </p>
        </div>
        <Field label="Logo (opsional, ditampilkan di surat jalan / tanda terima)">
          <div className="flex items-center gap-3">
            {form.logoUrl ? (
              <div className="relative">
                <img
                  src={getThumbnailUrl(form.logoUrl, 64)}
                  alt=""
                  className="w-16 h-16 rounded border object-contain"
                />
                <button
                  type="button"
                  aria-label="Hapus logo"
                  onClick={() => setForm((f) => ({ ...f, logoUrl: undefined }))}
                  className="absolute -top-1 -right-1 bg-white border rounded-full p-0.5 shadow"
                >
                  <X className="w-3 h-3 text-gray-500" />
                </button>
              </div>
            ) : (
              <div className="w-16 h-16 rounded border border-dashed grid place-items-center text-xs text-gray-400">
                <Upload className="w-5 h-5 text-gray-300" />
              </div>
            )}
            <input
              ref={logoFileRef}
              type="file"
              accept="image/*"
              aria-label="Unggah logo outlet"
              className="hidden"
              onChange={onLogoFile}
            />
            <Button
              variant="secondary"
              loading={logoUploading}
              onClick={() => logoFileRef.current?.click()}
            >
              {form.logoUrl ? 'Ganti' : 'Unggah'}
            </Button>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Kosongkan untuk pakai logo merek dari halaman Pengaturan.
          </p>
        </Field>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
            className="w-4 h-4 accent-gold-600"
          />
          <span className="text-sm font-bold text-gray-700">Outlet Aktif</span>
        </label>
        {editing && <OutletGiveawaySection outletId={editing.id} />}
        {err && <p className="text-sm text-red-600">{err}</p>}
      </div>
    </Modal>
  )
}
