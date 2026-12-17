import { useRef, type Dispatch, type SetStateAction } from 'react'
import type { AppSettings } from '@mandalika/api'
import { Upload, Trash2 } from 'lucide-react'
import {
  coverDaysError, deadStockDaysError, leadTimeDaysError, loginHistoryDaysError, safetyDaysError,
  MIN_COVER_DAYS, MAX_COVER_DAYS, MIN_DEAD_STOCK_DAYS, MAX_DEAD_STOCK_DAYS,
  MIN_LEAD_TIME_DAYS, MAX_LEAD_TIME_DAYS, MIN_LOGIN_HISTORY_DAYS, MAX_LOGIN_HISTORY_DAYS,
  MIN_SAFETY_DAYS, MAX_SAFETY_DAYS,
} from '../../lib/inputRules'
import { ROLE } from '../../lib/labels/role'
import { getThumbnailUrl } from '../../lib/uploadImage'
import { Button } from '../../ui/Button'
import { Input, Textarea } from '../../ui/Field'
import { Switch } from '../../ui/Switch'
import { SettingsCard } from './SettingsCard'
import { SettingRow } from './SettingRow'
import { changeAt, DEFAULT_SETTINGS, type CardId, type Change } from './settingsDiff'
import './operasional.css'

interface Props {
  s: AppSettings
  setS: Dispatch<SetStateAction<AppSettings>>
  changes: readonly Change[]
  changed: ReadonlySet<CardId>
  canEditRetention: boolean
  logoUploading: boolean
  onLogoFile: (file: File) => void
}

const periods = {
  loginHistoryDays: {
    label: 'Simpan riwayat login selama', name: 'Simpan riwayat login selama (hari)',
    min: MIN_LOGIN_HISTORY_DAYS, max: MAX_LOGIN_HISTORY_DAYS, error: loginHistoryDaysError,
    hint: 'Hanya Admin yang dapat mengubahnya.',
  },
  leadTimeDays: {
    label: 'Waktu tunggu (lead time)', name: 'Waktu tunggu (lead time) dalam hari',
    min: MIN_LEAD_TIME_DAYS, max: MAX_LEAD_TIME_DAYS, error: leadTimeDaysError,
    hint: 'Waktu dari permintaan hingga barang tiba. Bisa diubah di Outlet & Gudang.',
  },
  coverDays: {
    label: 'Hari cakupan', name: 'Hari cakupan',
    min: MIN_COVER_DAYS, max: MAX_COVER_DAYS, error: coverDaysError,
    hint: 'Target lama persediaan dari setiap permintaan barang.',
  },
  safetyDays: {
    label: 'Stok pengaman', name: 'Stok pengaman (hari jual)',
    min: MIN_SAFETY_DAYS, max: MAX_SAFETY_DAYS, error: safetyDaysError,
    hint: 'Cadangan tambahan berdasarkan jumlah hari penjualan.',
  },
  deadStockDays: {
    label: 'Batas stok mati', name: 'Batas stok mati (hari)',
    min: MIN_DEAD_STOCK_DAYS, max: MAX_DEAD_STOCK_DAYS, error: deadStockDaysError,
    hint: 'Produk yang tidak terjual selama periode ini ditandai di Daftar Stok dan tabel stok outlet.',
  },
}

export function OperasionalSection({ s, setS, changes, changed, canEditRetention, logoUploading, onLogoFile }: Props) {
  const roles = s.receiveApproverRoles ?? []
  const period = (key: keyof typeof periods) => {
    const f = periods[key]
    const value = s[key] ?? DEFAULT_SETTINGS[key]!
    const disabled = key === 'loginHistoryDays' && !canEditRetention
    const hintId = 'ops-hint-' + key
    return (
      <SettingRow title={<label htmlFor={'ops-' + key}>{f.label}</label>}
        hint={<span id={hintId}>{f.hint}</span>} change={changeAt(changes, key)}>
        <div className="ops-period">
          <Input id={'ops-' + key} type="number" aria-label={f.name} aria-describedby={hintId}
            min={f.min} max={f.max} step={1} required disabled={disabled} hint={`${f.min}–${f.max} hari`}
            value={Number.isNaN(value) ? '' : value} error={f.error(value)}
            onChange={e => {
              const days = e.currentTarget.valueAsNumber
              setS(p => ({ ...p, [key]: days }))
            }} />
          <span>hari</span>
        </div>
      </SettingRow>
    )
  }
  return (
    <div className="ops-settings">
      <div className="ops-column">
        <SettingsCard heading="h2" className="ops-card" title="Shift dan riwayat login" changed={changed.has('shift') || changed.has('loginHistory')}>
          <SettingRow title="Buka shift otomatis" hint="Shift dimulai saat kasir masuk ke POS." change={changeAt(changes, 'autoOpenShift')}>
            <Switch label="Buka shift otomatis" checked={s.autoOpenShift} onChange={autoOpenShift => setS(p => ({ ...p, autoOpenShift }))} />
          </SettingRow>
          {period('loginHistoryDays')}
        </SettingsCard>
        <SettingsCard heading="h2" className="ops-card ops-approval" title="Persetujuan stok dan transfer" changed={changed.has('approval') || changed.has('transfer')}>
          <SettingRow title="Wajib persetujuan stok" change={changeAt(changes, 'inventoryApprovalRequired')}
            hint="Koreksi stok, stok keluar, dan selisih opname perlu disetujui oleh orang yang tidak terlibat dalam dokumen tersebut.">
            <Switch label="Wajib persetujuan stok" checked={s.inventoryApprovalRequired ?? false}
              onChange={inventoryApprovalRequired => setS(p => ({ ...p, inventoryApprovalRequired }))} />
          </SettingRow>
          <div className="ops-roles">
            <h3>Peran penyetuju</h3>
            <p>Peran ini dapat menyetujui penerimaan transfer di POS dan perubahan stok jika persetujuan diwajibkan. Akses outlet tetap berlaku.</p>
          </div>
          <SettingRow title={ROLE.admin.label} hint="Selalu menjadi penyetuju.">
            <Switch label="Admin selalu dapat menyetujui" checked disabled onChange={() => {}} />
          </SettingRow>
          {(['manager', 'cashier'] as const).map(role => (
            <SettingRow key={role} title={ROLE[role].label} change={changeAt(changes, `receiveApproverRoles[${role}]`)}>
              <Switch label={`${ROLE[role].label} sebagai penyetuju`} checked={roles.includes(role)}
                onChange={checked => setS(p => {
                  const others = (p.receiveApproverRoles ?? []).filter(r => r !== role)
                  return { ...p, receiveApproverRoles: checked ? [...others, role] : others }
                })} />
            </SettingRow>
          ))}
        </SettingsCard>
      </div>
      <div className="ops-column ops-stock">
        <SettingsCard heading="h2" className="ops-card" title="Saran stok" changed={changed.has('saranstok')}>
          <p className="ops-description">Nilai ini menentukan jumlah yang disarankan saat stok rendah.</p>
          {period('leadTimeDays')}
          {period('coverDays')}
          {period('safetyDays')}
        </SettingsCard>
        <SettingsCard heading="h2" className="ops-card" title="Stok mati" changed={changed.has('deadstock')}>
          {period('deadStockDays')}
        </SettingsCard>
      </div>
      <ShippingDocuments s={s} setS={setS} changed={changed} logoUploading={logoUploading} onLogoFile={onLogoFile} />
    </div>
  )
}

function ShippingDocuments({ s, setS, changed, logoUploading, onLogoFile }: Pick<Props, 's' | 'setS' | 'changed' | 'logoUploading' | 'onLogoFile'>) {
  const fileRef = useRef<HTMLInputElement>(null)
  const doc = s.documents ?? {}
  const setDoc = (key: keyof NonNullable<AppSettings['documents']>, value: string) =>
    setS(p => ({ ...p, documents: { ...p.documents, [key]: value || undefined } }))
  const address = doc.addressLines?.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join(' · ')
  const contact = [doc.phone, doc.npwp && 'NPWP ' + doc.npwp].filter(Boolean).join(' · ')
  return (
    <SettingsCard heading="h2" className="ops-card ops-docs" title="Dokumen pengiriman" changed={changed.has('docs')}>
      <p className="ops-description">Identitas bawaan pada surat jalan dan tanda terima. Gudang atau outlet dapat menggunakan identitas sendiri.</p>
      <div className="ops-document-grid">
        <div className="ops-fields">
          <Input label="Nama merek" value={doc.brandName ?? ''} placeholder="Nama merek pada dokumen"
            onChange={e => setDoc('brandName', e.target.value)} />
          <Textarea label="Alamat" value={doc.addressLines ?? ''} rows={3} placeholder="Alamat lengkap" hint="Tekan Enter untuk menambah baris."
            onChange={e => setDoc('addressLines', e.target.value)} />
          <div className="ops-contact">
            <Input type="tel" label="Telepon" value={doc.phone ?? ''} onChange={e => setDoc('phone', e.target.value)} />
            <Input label="NPWP (opsional)" value={doc.npwp ?? ''} onChange={e => setDoc('npwp', e.target.value)} />
          </div>
        </div>
        <div className="ops-brand">
          <h3>Logo</h3>
          <div className="ops-logo">
            <input type="file" accept="image/*" ref={fileRef} aria-label="Unggah logo" hidden disabled={logoUploading}
              onChange={e => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) onLogoFile(file)
              }} />
            <Button variant="secondary" icon={<Upload size={16} />} loading={logoUploading} onClick={() => fileRef.current?.click()}>
              {logoUploading ? 'Mengunggah…' : doc.logoUrl ? 'Ganti logo' : 'Pilih gambar'}
            </Button>
            {doc.logoUrl && <Button icon={<Trash2 size={16} />} variant="ghost" disabled={logoUploading} onClick={() => setDoc('logoUrl', '')}>Hapus logo</Button>}
          </div>
          <p>Gunakan gambar persegi, maksimal 5 MB.</p>
          <h3>Pratinjau kepala dokumen</h3>
          <div className="ops-letterhead">
            {doc.logoUrl && <img width="56" height="56" src={getThumbnailUrl(doc.logoUrl, 160, 160)} alt="Logo" />}
            <div>
              <strong>{doc.brandName?.trim() || 'Nama lokasi'}</strong>
              {address && <p>{address}</p>}
              {contact && <p>{contact}</p>}
            </div>
          </div>
        </div>
      </div>
    </SettingsCard>
  )
}
