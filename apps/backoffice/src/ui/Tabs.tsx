import { useRef, type KeyboardEvent } from 'react'
import { cn } from './cn'

/** The tab that Left/Right/Home/End move focus to, or null for any other key. Wraps around. */
export function nextTabIndex(key: string, index: number, count: number): number | null {
  const last = count - 1
  if (last < 0) return null
  if (key === 'ArrowRight') return index === last ? 0 : index + 1
  if (key === 'ArrowLeft') return index === 0 ? last : index - 1
  if (key === 'Home') return 0
  if (key === 'End') return last
  return null
}

export type TabsVariant = 'pill' | 'underline' | 'sub'

const STRIP: Record<TabsVariant, string> = {
  pill: 'inline-flex h-10 items-center rounded-xl bg-ink-900/5 p-1',
  // Level 1, under a page header: text tabs on a hairline.
  // Hairline as an inset shadow (not a border) so the selected tab's underline covers it without a -1px overlap,
  // which would make the scrolling strip show a vertical scrollbar.
  underline: 'flex min-h-10 items-end gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-paper-2)]',
  // Level 2, inside a section: smaller and quieter than the strip above it.
  sub: 'inline-flex h-8 items-center gap-0.5 rounded-lg bg-paper-1 p-0.5',
}
const TAB: Record<TabsVariant, { base: string; on: string; off: string }> = {
  pill: {
    // Same weight selected or not, tabular figures: the strip never changes width on selection.
    base: 'h-8 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold tabular-nums transition-colors',
    on: 'bg-white text-ink-900 shadow-sm',
    off: 'text-ink-700 hover:text-ink-900',
  },
  underline: {
    base: 'h-10 whitespace-nowrap border-b-2 px-3 focus-visible:ring-inset text-sm font-semibold tabular-nums transition-colors',
    on: 'border-brand-strong text-ink-900',
    off: 'border-transparent text-ink-700 hover:text-ink-900',
  },
  sub: {
    base: 'h-7 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold tabular-nums transition-colors',
    on: 'bg-white text-ink-900 ring-1 ring-brand-strong',
    off: 'text-ink-700 hover:text-ink-900',
  },
}

interface TabsProps<T extends string> {
  value: T
  onChange: (value: T) => void
  tabs: ReadonlyArray<{ id: T; label: string; dirty?: boolean }>
  className?: string
  /** For a strip nested under another one: its data-tab-key becomes "scope.id", so keys stay unique on the page. */
  scope?: string
  /** Accessible name of the strip when the surrounding heading doesn't name it. */
  label?: string
  /** 'pill' (default) is the segmented control; 'underline' = level-1 view tabs; 'sub' = level-2 tabs inside a section. */
  variant?: TabsVariant
}

/**
 * Segmented control (e.g. Pengguna / Manajemen Role) with the WAI-ARIA tab pattern: role tablist/tab,
 * aria-selected, a roving tabindex, and Left/Right/Home/End to move focus.
 *
 * Activation is manual: arrows only move focus, Enter/Space (a native button click) selects. Selecting changes the
 * URL and can raise the unsaved-changes guard, so it must not fire on every arrow press. No aria-controls: the
 * screens that own the panels don't mark them as tabpanels yet.
 */
export function Tabs<T extends string>({ value, onChange, tabs, className, scope, label, variant = 'pill' }: TabsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  // With no matching value (a stale URL) the first tab stays reachable by keyboard.
  const tabStop = tabs.some((t) => t.id === value) ? value : tabs[0]?.id

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = nextTabIndex(e.key, index, tabs.length)
    if (target === null) return
    e.preventDefault()
    refs.current[target]?.focus()
  }

  return (
    <div role="tablist" aria-label={label} className={cn(STRIP[variant], className)}>
      {tabs.map((t, i) => {
        const selected = value === t.id
        return (
          <button
            type="button"
            role="tab"
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            data-tab-key={scope ? `${scope}.${t.id}` : t.id}
            aria-selected={selected}
            tabIndex={t.id === tabStop ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              TAB[variant].base,
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong',
              selected ? TAB[variant].on : TAB[variant].off,
            )}
          >
            {t.label}
            {t.dirty && (
              <span aria-hidden="true" data-dirty="true" className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" />
            )}
          </button>
        )
      })}
    </div>
  )
}
