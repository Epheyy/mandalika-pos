import type { Outlet, User } from '@mandalika/api'
import { Edit2, KeyRound } from 'lucide-react'
import type { Column } from '../../ui/DataTable'
import { IconButton } from '../../ui/IconButton'
import { Avatar } from '../../ui/Avatar'
import { ROLE } from '../../lib/labels/role'
import { labelOf } from '../../lib/labels/types'
import { matchingProfile } from './accessProfiles'
import { outletLabel } from './coverage'

interface UserColumnOptions {
  me: User | null | undefined
  outlets: readonly Outlet[]
  onResetPassword: (u: User) => void
  onEdit: (u: User) => void
}

/** Columns of the Pengguna list. Row actions show only to an admin, never on the admin's own row. */
export function userColumns({ me, outlets, onResetPassword, onEdit }: UserColumnOptions): Column<User>[] {
  const outletNameOf = (id: string) => outlets.find((o) => o.id === id)?.name ?? '—'
  const canAct = (u: User) => me?.role === 'admin' && u.id !== me?.id
  return [
    {
      id: 'nama',
      header: 'Pengguna',
      cell: (u) => (
        <div className="flex items-center gap-3">
          <Avatar user={u} className="size-9 bg-paper-1 text-xs text-brand max-md:hidden" />
          <div className="min-w-0 wrap-anywhere">
            <p className="text-sm font-semibold text-ink-900">
              {u.displayName}
              {u.id === me?.id && <span className="ml-2 text-xs font-bold text-ink-700">(Anda)</span>}
            </p>
            <p className="text-[13px] text-ink-500">{u.email}</p>
            <div className="mt-1 text-xs text-ink-700 md:hidden">
              <p>{outletLabel(u, outletNameOf)}</p>
              <p>{matchingProfile(u)?.label ?? `${labelOf(ROLE, u.role).label} · ${u.permissions?.length ?? 0} izin`}</p>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'permission',
      header: 'Profil akses', hideOnMobile: true,
      cell: u => matchingProfile(u)?.label ?? `Manual (${u.permissions?.length ?? 0} izin)`,
    },
    {
      id: 'outlet',
      header: 'Outlet utama', hideOnMobile: true,
      cell: u => outletLabel(u, outletNameOf),
    },
    { id: 'role', header: 'Role', hideOnMobile: true, cell: u => labelOf(ROLE, u.role).label },
    {
      id: 'aksi',
      header: 'Aksi',
      hideable: false,
      align: 'right',
      cell: (u) =>
        canAct(u) ? (
          <div className="flex items-center justify-end gap-1">
            <IconButton label={`Reset kata sandi ${u.displayName}`} onClick={() => onResetPassword(u)}><KeyRound className="h-4 w-4" /></IconButton>
            <IconButton label={`Edit ${u.displayName}`} onClick={() => onEdit(u)}><Edit2 className="h-4 w-4" /></IconButton>
          </div>
        ) : null,
    },
  ]
}
