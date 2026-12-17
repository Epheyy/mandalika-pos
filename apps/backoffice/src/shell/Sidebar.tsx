import { useEffect, useRef, useState, type RefObject } from 'react'
import { useFocusTrap } from '../ui/focus'
import { Search, X } from 'lucide-react'
import type { User } from '@mandalika/api'
import { UserMenu } from './UserMenu'
import { BRAND } from '../lib/brand'
import { Link } from '../lib/router/Link'
import { hashFor, type NavId, type RouteGroup } from '../lib/router/routes'
import { cn } from '../ui/cn'
import type { NavBadge } from './navBadgeModel'
import { searchShortcutLabel } from './shortcutLabel'

interface SidebarProps {
  groups: readonly RouteGroup[]
  activeId: NavId | null
  badgeOf: (id: NavId) => NavBadge | null
  user: User
  onLogout: () => Promise<void>
  /** The slide-in drawer below the lg breakpoint. */
  compact: boolean
  open: boolean
  onClose: () => void
}

function CountBadge({ badge }: { badge: NavBadge }) {
  return (
    <span
      aria-label={badge.label}
      className={cn(
        'ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold',
        badge.tone === 'danger' ? 'bg-danger-solid text-on-brand' : 'bg-warn-bg text-warn-strong',
      )}
    >
      {badge.count}
    </span>
  )
}

export function Sidebar({ groups, activeId, badgeOf, user, onLogout, compact, open, onClose }: SidebarProps) {
  const [search, setSearch] = useState('')
  const root = useRef<HTMLElement>(null)
  useFocusTrap(open, root)
  useEffect(() => {
    if (!open) return
    const desktop = window.matchMedia('(min-width: 1024px)')
    desktop.addEventListener('change', onClose)
    return () => desktop.removeEventListener('change', onClose)
  }, [open, onClose])

  const term = search.trim().toLocaleLowerCase('id')
  const results = term && (!compact || open) ? groups.map(({ section, routes }) => ({
    section,
    routes: routes.filter(route => route.label.toLocaleLowerCase('id').includes(term)),
  })).filter(group => group.routes.length) : groups
  const close = () => { setSearch(''); onClose() }
  const Shell = open ? 'div' : 'aside'
  return (
    <>
      {open && (
        <button type="button" aria-label="Tutup menu" tabIndex={-1}
          className="fixed inset-0 z-[26] bg-ink-900/40 lg:hidden" onClick={close} />
      )}
      {/* Below lg the open menu is a modal dialog (a div: an aside may not take that role); the sidebar stays a landmark. */}
      <Shell ref={root as RefObject<HTMLDivElement>} id="menu-utama" {...(open ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Menu navigasi' } : {})}
        onKeyDown={event => {
          if (event.key !== 'Escape' || root.current?.querySelector('[aria-expanded="true"]')) return
          if (search) setSearch('')
          else if (open) close()
        }}
        className={cn(
          'bo-sidebar max-lg:surface-solid lg:surface-glass-static fixed inset-y-0 left-0 z-30 flex w-64 flex-col lg:static lg:shrink-0',
          compact ? 'lg:w-16' : '2xl:w-[270px]',
          !open && 'max-lg:hidden',
        )}
      >
        <div className={cn('flex h-(--bo-topbar-h) shrink-0 items-center gap-3 border-b border-sidebar-foreground/10 px-5', compact && 'lg:justify-center lg:px-0')}>
          <img src={BRAND.id === 'mandalika' ? '/brands/mandalika-mark.png' : BRAND.logoUrl} alt={compact ? BRAND.name : ''} className="size-10 shrink-0 object-contain" />
          <div className={cn('min-w-0', compact && 'lg:hidden')}>
            <p className="truncate text-base font-semibold tracking-tight">{BRAND.name}</p>
            <p className="text-xs tracking-wide text-sidebar-foreground/80">Back Office</p>
          </div>
          <button type="button" aria-label="Sembunyikan menu" title="Sembunyikan menu" onClick={close}
            className="ml-auto grid size-11 shrink-0 place-items-center rounded-md hover:bg-sidebar-foreground/10 lg:hidden">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className={cn('mx-3.5 mt-4 relative', compact && 'lg:hidden')}>
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-sidebar-foreground/70" aria-hidden="true" />
          <input id="menu-search" aria-keyshortcuts="Meta+k Control+k" type="search" aria-label="Cari menu" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Cari menu" className="h-11 w-full rounded-md border border-sidebar-accent/70 bg-sidebar-foreground/5 pl-9 pr-2 text-base text-sidebar-foreground placeholder:text-sidebar-foreground/70 lg:h-10 lg:text-[13px]" />
          {!search && <kbd aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-sidebar-foreground/20 px-1.5 text-xs text-sidebar-foreground/75 lg:block">{searchShortcutLabel()}</kbd>}
        </div>
        <nav aria-label="Menu utama" className="flex-1 overflow-y-auto px-3 pb-3">
          {results.length === 0 && <p role="status" className="p-3 text-sm">{term ? 'Menu tidak ditemukan.' : 'Tidak ada menu yang dapat diakses.'}</p>}
          {results.map(({ section, routes }) => (
            <div key={section.id} className="pt-5">
              <h2 className={cn('px-3 pb-1 text-xs font-semibold uppercase tracking-[.1em] text-sidebar-accent', compact && 'lg:sr-only')}>
                {section.label}
              </h2>
              <ul className="space-y-0">
                {routes.map(route => {
                  const Icon = route.icon
                  const active = route.id === activeId
                  const badge = badgeOf(route.id)
                  return (
                    <li key={route.id}>
                      <Link to={hashFor(route)} navId={route.id} title={route.label}
                        aria-current={active ? 'page' : undefined} onNavigated={close}
                        className={cn(
                          'relative flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-[13px] leading-5 lg:min-h-10 2xl:text-sm',
                          compact && 'lg:justify-center lg:px-0',
                          active ? 'bg-sidebar-accent/15 font-semibold' : 'text-sidebar-foreground/85 hover:bg-sidebar-foreground/5 hover:text-sidebar-foreground',
                        )}>
                        <Icon strokeWidth={1.6} className="size-4 shrink-0 2xl:size-[17px]" aria-hidden="true" />
                        <span className={cn(compact && 'lg:sr-only')}>{route.label}</span>
                        {badge && <span className={cn('ml-auto', compact && 'lg:absolute lg:-right-1 lg:-top-1')}><CountBadge badge={badge} /></span>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
        <UserMenu user={user} sidebar compact={compact} onLogout={onLogout} />
      </Shell>
    </>
  )
}
