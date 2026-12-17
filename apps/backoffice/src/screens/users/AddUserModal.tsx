import type { Outlet } from '@mandalika/api'
import { Button } from '../../ui/Button'
import { Input, Field } from '../../ui/Field'
import { SlideOver } from '../../ui/SlideOver'
import { PermissionPicker, permissionsForRole } from './PermissionPicker'
import { RolePicker } from './RolePicker'
import { OutletCoverageField } from './OutletCoverageField'
import { coverageError, coverageForRole, type CoverageValue } from './coverage'
import { passwordLengthError } from './resetPassword'
import { ProfilePicker } from './ProfilePicker'
import { applyProfile, type AccessProfile } from './accessProfiles'
import type { Role } from './roles'

type NewUserForm = {
  displayName: string
  email: string
  password: string
  role: Role
  profile?: AccessProfile
  coverage: CoverageValue
  permissions: string[]
}

interface AddUserModalProps {
  open: boolean
  onClose: () => void
  dirty: boolean
  onCancel: () => void
  nf: NewUserForm
  setNf: React.Dispatch<React.SetStateAction<NewUserForm>>
  busy: boolean
  outlets: Outlet[]
  /** The server's refusal of the last save, shown inside the dialog. */
  error?: string | null
  onSave: () => void
}

function AddUserModal({ open, onClose, dirty, onCancel, nf, setNf, busy, outlets, error, onSave }: AddUserModalProps) {
  const passwordError = passwordLengthError(nf.password)
  return (
    <SlideOver
      open={open}
      onClose={onClose}
      dirty={dirty && !busy}
      title="Tambah Pengguna"
      footer={
        <SlideOver.Footer>
          <Button variant="secondary" disabled={busy} onClick={onCancel}>Batal</Button>
          <Button loading={busy} disabled={!!passwordError || !!coverageError(nf.role, nf.coverage)} onClick={onSave}>{busy ? 'Menambahkan...' : 'Tambah'}</Button>
        </SlideOver.Footer>
      }
    >
      <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-4">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {[
          { k: 'displayName' as const, label: 'Nama *', type: 'text', autoComplete: 'off' },
          { k: 'email' as const, label: 'Email *', type: 'email', autoComplete: 'off' },
          { k: 'password' as const, label: 'Kata Sandi *', type: 'password', autoComplete: 'new-password' },
        ].map(({ k, label, type, autoComplete }) => (
          <Input
            key={k}
            label={label}
            type={type}
            autoComplete={autoComplete}
            value={nf[k]}
            hint={k === 'password' ? 'Minimal 8 karakter' : undefined}
            error={k === 'password' && nf.password ? passwordError : undefined}
            onChange={(e) => setNf((f) => ({ ...f, [k]: e.target.value }))} />
        ))}
        <ProfilePicker
          profile={nf.profile}
          onChange={profile => setNf(f => profile
            ? { ...f, ...applyProfile(profile, f.role, f.coverage) }
            : { ...f, profile: undefined })}
        />
        {!nf.profile && <Field label="Role">
          <RolePicker value={nf.role} onChange={(r) => setNf((f) => ({ ...f, role: r, coverage: coverageForRole(f.role, r, f.coverage), permissions: permissionsForRole(r, f.permissions, f.role) }))} />
        </Field>}
        <OutletCoverageField specificOnly={!!nf.profile} role={nf.role} value={nf.coverage} onChange={(coverage) => setNf((f) => ({ ...f, coverage }))} outlets={outlets} />
        {!nf.profile && nf.role !== 'admin' && (
          <Field label="Izin akses">
            <PermissionPicker
              selected={nf.permissions}
              onToggle={(p) => setNf((f) => ({ ...f, permissions: f.permissions.includes(p) ? f.permissions.filter((x) => x !== p) : [...f.permissions, p] }))}
              compact
            />
          </Field>
        )}
      </fieldset>
    </SlideOver>
  )
}

export type { NewUserForm }
export { AddUserModal }
