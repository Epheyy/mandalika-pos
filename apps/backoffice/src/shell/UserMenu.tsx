import { useId, useRef, useState } from 'react'
import { Avatar } from '../ui/Avatar'
import { cn } from '../ui/cn'
import { ChevronsUpDown, LogOut } from 'lucide-react'
import type { User } from '@mandalika/api'
import { labelOf } from '../lib/labels/types'
import { matchingProfile } from '../screens/users/accessProfiles'
import { ROLE } from '../lib/labels/role'
import { useDismiss } from './useDismiss'

interface UserMenuProps {
  user: User
  sidebar?: boolean
  compact?: boolean
  /** Asks the leave guard first; signs out only when it allows. */
  onLogout: () => void | Promise<void>
}

/** Who is signed in, and "Keluar" (D-72: moved here from the sidebar footer). */
export function UserMenu({ user, onLogout, sidebar, compact }: UserMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panelId = useId()
  useDismiss(open, () => setOpen(false), root)
  const role = matchingProfile(user)?.label ?? labelOf(ROLE, user.role).label

  return (
    <div ref={root} className={cn('relative', sidebar && 'border-t border-sidebar-foreground/15')}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={sidebar ? 'Akun ' + user.displayName : `${user.displayName} · ${role}`}
        title={user.displayName}
        onClick={() => setOpen(v => !v)}
        className={cn('flex items-center text-left', sidebar
          ? 'w-full gap-3.5 px-5 py-4 hover:bg-sidebar-foreground/5'
          : 'size-11 justify-center rounded-full hover:bg-paper-1', compact && 'lg:justify-center lg:px-0')}
      >
        <Avatar user={user} className={sidebar
          ? 'size-9 rounded-full bg-sidebar-accent/15 text-xs text-sidebar-foreground ring-1 ring-sidebar-accent/40'
          : 'size-9 bg-paper-1 text-[13px] text-brand'} />
        {sidebar && (
          <>
            <span className={cn('min-w-0 flex-1', compact && 'lg:sr-only')}>
              <span className="block truncate text-[13px] font-semibold">{user.displayName}</span>
              <span className="block truncate text-xs text-sidebar-foreground/80">{role}</span>
            </span>
            <ChevronsUpDown aria-hidden="true" size={16} className={cn('shrink-0', compact && 'lg:hidden')} />
          </>
        )}
      </button>
      {open && (
        <div
          id={panelId} role="region" aria-label="Akun pengguna"
          className={cn('surface-solid absolute z-40 w-56 rounded-xl p-1.5 text-ink-900',
            sidebar ? 'bottom-full left-3 mb-1' : 'right-0 top-full mt-1')}
        >
          <p className="px-3 py-2 text-xs text-ink-500">
            Masuk sebagai <b className="text-ink-900">{user.displayName}</b> · {role}
          </p>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              void onLogout()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold text-ink-700 hover:bg-danger-bg hover:text-danger focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> Keluar
          </button>
        </div>
      )}
    </div>
  )
}
