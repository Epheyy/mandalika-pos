import type { User } from '@mandalika/api'
import { cn } from './cn'

export function Avatar({ user, className }: { user: Pick<User, 'displayName' | 'photoURL'>; className?: string }) {
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold', className)}>
      {user.photoURL ? <img src={user.photoURL} alt="" className="size-full object-cover" /> : initials}
    </span>
  )
}
