import { useRef, useState } from 'react'
import {
  Ban, CalendarDays, ChartNoAxesColumn, ChevronRight, Clock3, Download, Gift, GitCompareArrows,
  PackageMinus, PackageOpen, ReceiptText, SearchX, TicketPercent, UsersRound, type LucideIcon,
} from 'lucide-react'
import { Button } from '../../ui/Button'
import { EmptyState } from '../../ui/EmptyState'
import { ListSearch } from '../../ui/Field'
import { Card } from '../../ui/Card'
import { PageHeader } from '../../ui/PageHeader'
import { cn } from '../../ui/cn'
import { buildHash } from '../../lib/router/hash'
import { Link } from '../../lib/router/Link'
import { getRouteLocation } from '../../lib/router/navigate'
import type { RouteTab } from '../../lib/router/routes'
import { carriedDays } from './reportFilters'
import { chooserGroups, chooserLabel, reportDescriptions } from './chooserGroups'
import { markFocusTitle, useFocusTitle } from './focusTitle'

const icons: Record<string, LucideIcon> = {
  orders: ReceiptText, export: Download, shifts: Clock3, refund: ReceiptText, voids: Ban,
  grants: Gift, codeReport: TicketPercent, bundles: PackageOpen, oversell: PackageMinus,
  weekly: CalendarDays, sales: UsersRound, peak: ChartNoAxesColumn, compare: GitCompareArrows,
}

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
  const [search, setSearch] = useState('')
  const groups = chooserGroups(tabs, search)
  const count = groups.reduce((total, group) => total + group.tabs.length, 0)
  const query = getRouteLocation().query
  const root = useRef<HTMLDivElement>(null)
  useFocusTitle(root)
  return (
    <div ref={root} className="bo-worklist p-6 space-y-6">
      <PageHeader title="Pilih laporan" className="items-center! max-sm:[&>div]:w-full" actions={
        <div className="w-full sm:w-80 2xl:w-84">
          <ListSearch label="Cari laporan" value={search} onChange={setSearch} />
        </div>
      } />
      <span role="status" className="sr-only">{count} laporan</span>
      {count === 0 && <EmptyState icon={<SearchX />} title="Laporan tidak ditemukan"
        subtitle="Coba nama laporan atau kata kunci lain."
        action={<Button variant="secondary" onClick={() => setSearch('')}>Hapus pencarian</Button>} />}
      <div className="space-y-4 2xl:space-y-4.5">
        {groups.map((g) => (
          <Card key={g.title} className="overflow-hidden" role="group" aria-label={g.title}>
            <div className="flex min-h-13 items-center justify-between gap-2 bg-paper-1 px-4 sm:px-5">
              <h2 className="text-base font-semibold tracking-tight text-ink-900">{g.title}</h2>
              <span className="shrink-0 text-xs text-ink-500">{g.tabs.length} laporan</span>
            </div>
            <div className="border-t border-paper-2 divide-y divide-paper-2">
              {g.tabs.map((t) => {
                const on = t.key === lastKey
                const Icon = icons[t.key] ?? ReceiptText
                return (
                  <Link
                    key={t.key}
                    to={buildHash([base, t.slug], carriedDays(query, 'export', t.key))}
                    data-tab-key={t.key}
                    aria-current={on ? 'true' : undefined}
                    onClick={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) markFocusTitle() }}
                    className={cn(
                      'grid min-h-15 2xl:min-h-[61px] grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-sm sm:px-5 md:grid-cols-[auto_23%_1fr_auto] focus-visible:outline-offset-[-3px]!',
                      on ? 'bg-paper-1 text-brand-strong' : 'text-ink-900 hover:bg-paper-1',
                    )}
                  >
                    <Icon size={18} strokeWidth={1.6} aria-hidden="true" className="text-brand" />
                    <span className="font-medium">
                      {chooserLabel(t, oversellOpen)}
                      {on && <span className="block text-xs text-brand">Terakhir dibuka</span>}
                    </span>
                    <span className="text-ink-500 max-md:col-start-2 max-md:row-start-2">{reportDescriptions[t.key]}</span>
                    <ChevronRight size={16} aria-hidden="true" className="text-brand max-md:col-start-3 max-md:row-span-2 max-md:row-start-1" />
                  </Link>
                )
              })}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
