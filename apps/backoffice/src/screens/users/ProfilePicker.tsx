import { Check } from 'lucide-react'
import { Select } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { ACCESS_PROFILES, profileMenus, type AccessProfile } from './accessProfiles'
import { permissionList, type PermissionChanges } from './permissionChanges'
import { ROLE_LABEL } from './roles'

interface ProfilePickerProps {
  profile?: AccessProfile
  onChange: (profile?: AccessProfile) => void
  /** Editing an existing account: what choosing this profile removes and adds against its stored permissions. */
  changes?: PermissionChanges
}

function menuSummary(profile: AccessProfile) {
  const menus = profileMenus(profile)
  if (profile.role === 'admin') return `Semua menu (${menus.length})`
  return menus.map(menu => menu.label).join(' · ') || 'POS saja'
}

export function ProfilePicker({ profile, onChange, changes }: ProfilePickerProps) {
  const menus = profile && profileMenus(profile)
  return (
    <div className="space-y-5">
      <Select
        label={<>Profil akses <span aria-hidden="true" className="text-danger">*</span></>}
        aria-required="true"
        value={profile?.id ?? 'manual'}
        onChange={event => onChange(ACCESS_PROFILES.find(p => p.id === event.target.value))}
      >
        <option value="manual">Atur manual</option>
        {ACCESS_PROFILES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </Select>
      {profile ? (
        <div role="status" className="space-y-2.5 text-sm text-ink-500">
          <p className="font-medium">Menu yang dapat diakses</p>
          {profile.role === 'manager' ? (
            <ul className="grid grid-cols-1 gap-x-3 gap-y-2 min-[370px]:grid-cols-2">
              {menus?.map(menu => (
                <li key={menu.id} className="flex items-center gap-2 text-ink-900">
                  <Check aria-hidden="true" size={16} className="shrink-0 text-ok" />{menu.label}
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-900">{menuSummary(profile)}</p>}
          {profile.id !== 'spv' && <p>{profile.note}</p>}
          {changes && <PermissionChangeList changes={changes} />}
        </div>
      ) : (
        <p className="text-xs text-ink-700">Memilih profil mengganti role dan izin di formulir ini. Periksa cakupan outlet sebelum menyimpan.</p>
      )}
    </div>
  )
}

/** Words, not colour: the heading says whether a permission goes or comes. */
function PermissionChangeList({ changes }: { changes: PermissionChanges }) {
  const { removed, added } = changes
  const outlets = changes.outlets ?? []
  if (removed.length === 0 && added.length === 0 && outlets.length === 0 && !changes.allOutlets && !changes.demoted && !changes.backoffice) return <p>Izin tidak berubah.</p>
  return (
    <div className="space-y-1.5 border-t border-paper-2 pt-2.5">
      {changes.demoted && <p><span className="font-semibold text-ink-900">Akses penuh Admin akan hilang.</span></p>}
      {changes.backoffice && <p><span className="font-semibold text-ink-900">Akun ini tidak bisa lagi masuk ke Backoffice.</span></p>}
      {removed.length > 0 && (
        <p><span className="font-semibold text-ink-900">Izin yang akan dihapus ({removed.length}):</span> {permissionList(removed)}</p>
      )}
      {added.length > 0 && (
        <p><span className="font-semibold text-ink-900">Izin yang akan ditambah ({added.length}):</span> {permissionList(added)}</p>
      )}
      {changes.allOutlets && <p><span className="font-semibold text-ink-900">Semua Outlet akan dilepas.</span></p>}
      {outlets.length > 0 && (
        <p><span className="font-semibold text-ink-900">Outlet yang akan dilepas ({outlets.length}):</span> {outlets.join(', ')}</p>
      )}
    </div>
  )
}

export function AccessMatrix({ onClose }: { onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title="Matriks akses" size="2xl">
      <p className="mb-4 text-sm text-ink-700">
        Profil mengisi role dan izin saat menambah atau mengedit pengguna. Akun yang diatur manual dapat memiliki akses berbeda.
      </p>
      <div className="overflow-hidden rounded-md border border-paper-2">
        <div aria-hidden="true" className="hidden grid-cols-[1fr_1fr_2fr] gap-4 bg-paper-1 px-4 py-2 text-xs font-semibold text-ink-700 md:grid">
          <span>Profil dan role</span><span>Cakupan outlet</span><span>Menu backoffice</span>
        </div>
        {ACCESS_PROFILES.map(profile => {
          const menus = profileMenus(profile)
          return (
            <section key={profile.id} className="grid gap-2 border-t border-paper-2 px-4 py-3 text-sm text-ink-900 md:grid-cols-[1fr_1fr_2fr] md:gap-4">
              <div>
                <h3 className="font-semibold">{profile.label}</h3>
                <p className="text-xs text-ink-700">Role {ROLE_LABEL[profile.role]}</p>
              </div>
              <p>{profile.scope}</p>
              <div className="space-y-1">
                {profile.role === 'admin' ? (
                  <details>
                    <summary className="cursor-pointer text-brand-strong">{menuSummary(profile)}</summary>
                    <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                      {menus.map(menu => <li key={menu.id}>{menu.label}</li>)}
                    </ul>
                  </details>
                ) : <p>{menuSummary(profile)}</p>}
                <p className="text-xs text-ink-700">{profile.note}</p>
              </div>
            </section>
          )
        })}
      </div>
      <details className="mt-4 text-sm text-ink-700">
        <summary className="cursor-pointer font-semibold text-brand-strong">Rincian laporan</summary>
        {ACCESS_PROFILES.map(profile => {
          const report = profileMenus(profile).find(menu => menu.id === 'reports')
          return report && <p key={profile.id} className="mt-2"><b>{profile.label}</b> · {report.tabs.join(', ')}</p>
        })}
      </details>
    </Modal>
  )
}
