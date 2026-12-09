import { useRef } from 'react'
import { Card } from '../../ui/Card'
import { PageHeader } from '../../ui/PageHeader'
import { cn } from '../../ui/cn'
import { buildHash } from '../../lib/router/hash'
import { Link } from '../../lib/router/Link'
import { getRouteLocation } from '../../lib/router/navigate'
import type { RouteTab } from '../../lib/router/routes'
import { carriedDays } from './reportFilters'
import { chooserGroups, chooserLabel } from './chooserGroups'
import { markFocusTitle, useFocusTitle } from './focusTitle'

interface ReportChooserProps {
  /** The reports this user may open, in route order. */
  tabs: readonly RouteTab[]
  /** The screen's first path segment ("laporan"). */
  base: string
  /** The report opened last in this session; its link is the highlighted one. */
  lastKey: string | null
  oversellOpen: number
}

/** "#/laporan" with no report named: three grouped cards of links to the reports. */
export function ReportChooser({ tabs, base, lastKey, oversellOpen }: ReportChooserProps) {
  const groups = chooserGroups(tabs)
  const query = getRouteLocation().query
  const root = useRef<HTMLDivElement>(null)
  useFocusTitle(root)
  return (
    <div ref={root} className="p-6 space-y-5">
      <PageHeader title="Pilih laporan" />
      {groups.map((g) => (
        <Card key={g.title} className="p-4" role="group" aria-label={g.title}>
          <h3 className="text-base font-black text-ink-900">{g.title}</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {g.tabs.map((t) => {
              const on = t.key === lastKey
              return (
                <Link
                  key={t.key}
                  to={buildHash([base, t.slug], carriedDays(query, 'export', t.key))}
                  data-tab-key={t.key}
                  aria-current={on ? 'true' : undefined}
                  onClick={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) markFocusTitle() }}
                  className={cn(
                    'inline-flex h-10 items-center rounded-lg px-4 text-sm font-bold ring-1 ring-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong',
                    on ? 'bg-brand-strong text-on-brand ring-transparent' : 'bg-paper-1 text-ink-900 ring-ink-900/10 hover:bg-paper-2',
                  )}
                >
                  {chooserLabel(t, oversellOpen)}
                  {on && <span className="sr-only"> (terakhir dibuka)</span>}
                </Link>
              )
            })}
          </div>
        </Card>
      ))}
    </div>
  )
}
