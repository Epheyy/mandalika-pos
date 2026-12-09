import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet, User } from '@mandalika/api'
import { activeOutletOf } from '../lib/outletCoverage'

// The hub's wiring of the outlet label: the name follows the outlet in force, the request keeps the raw choice.
const s = vi.hoisted(() => ({
  user: null as Pick<User, 'role' | 'outletId' | 'outletIds' | 'allOutlets' | 'permissions'> | null,
  chosen: null as string | null,
  tab: 'peak' as 'peak' | 'compare' | 'export' | 'shifts',
  path: ['laporan', 'x'] as string[],
}))
const outlets = [{ id: 'o1', name: 'Outlet Satu' }, { id: 'o2', name: 'Outlet Dua' }] as Outlet[]

vi.mock('../auth', () => ({ useAuth: () => ({ user: s.user }) }))
vi.mock('../outlet', () => ({
  useOutlet: () => ({ outletId: s.chosen, activeOutletId: activeOutletOf(s.chosen, s.user) }),
  useActiveOutletId: () => activeOutletOf(s.chosen, s.user),
}))
vi.mock('../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: outlets, error: null, loading: false, refetch: async () => {} }),
}))
vi.mock('../lib/router/useScreenTabs', () => ({
  useScreenTabs: () => ({
    tabs: [
      { key: 'peak', slug: 'jam-ramai', label: 'Jam Ramai' }, { key: 'compare', slug: 'bandingkan-periode', label: 'Bandingkan Periode' },
      { key: 'export', slug: 'unduh-data', label: 'Unduh data' }, { key: 'shifts', slug: 'shift', label: 'Shift' },
    ],
    tab: s.tab,
  }),
}))
vi.mock('../lib/router/useListState', () => ({
  useListState: (schema: Record<string, { default: unknown }>) => [
    Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, v.default])),
    () => {},
  ],
}))
vi.mock('../lib/router/useRoute', () => ({ useRoute: () => ({ path: s.path, query: {} }) }))
vi.mock('../lib/router/navigate', () => ({ getRouteLocation: () => ({ path: [], query: {} }), navigate: async () => {} }))
vi.mock('./reports/useOversellOpenCount', () => ({ useOversellOpenCount: () => 0 }))
vi.mock('./reports/useHistoricalPaymentIds', () => ({ useHistoricalPaymentIds: () => [] }))
vi.mock('./reports/PeakHoursTab', () => ({
  PeakHoursTab: (p: { outletId: string; outletName: string | null }) => <output>{`peak name=${p.outletName ?? 'ALL'} req=${p.outletId || '-'}`}</output>,
}))
vi.mock('./reports/PeriodCompareTab', () => ({
  PeriodBControls: () => null,
  PeriodCompareTab: (p: { outletId: string; outletName: string | null }) => <output>{`compare name=${p.outletName ?? 'ALL'} req=${p.outletId || '-'}`}</output>,
}))
type ScopeProps = { outletId: string | null | undefined; activeOutletId: string | null }
vi.mock('./reports/ExportTab', () => ({
  ExportTab: (p: ScopeProps) => <output>{`export active=${p.activeOutletId ?? 'ALL'} req=${p.outletId || '-'}`}</output>,
}))
vi.mock('./reports/ShiftsTab', () => ({
  ShiftsTab: (p: ScopeProps) => <output>{`shifts active=${p.activeOutletId ?? 'ALL'} req=${p.outletId || '-'}`}</output>,
}))

import Reports from './Reports'

const manager = (outletIds: string[]) => ({ role: 'manager' as const, outletId: outletIds[0], outletIds, allOutlets: false, permissions: ['view_reports'] })
const admin = { role: 'admin' as const, outletId: null, outletIds: [], allOutlets: false, permissions: [] }
const render = (user: typeof s.user, chosen: string | null, tab: typeof s.tab) => {
  Object.assign(s, { user, chosen, tab, path: ['laporan', 'x'] })
  return renderToStaticMarkup(<Reports />)
}

describe('Reports hub outlet label', () => {
  it('names the home outlet of a Manajer with no choice, while the request keeps the raw (empty) choice', () => {
    expect(render(manager(['o1']), null, 'peak')).toContain('peak name=Outlet Satu req=-')
    expect(render(manager(['o2', 'o1']), null, 'peak')).toContain('peak name=Outlet Dua req=-')
    expect(render(manager(['o1']), null, 'compare')).toContain('compare name=Outlet Satu req=-')
  })
  it('names the chosen outlet and sends it', () => {
    expect(render(manager(['o1', 'o2']), 'o2', 'peak')).toContain('peak name=Outlet Dua req=o2')
    expect(render(admin, 'o1', 'compare')).toContain('compare name=Outlet Satu req=o1')
  })
  it('stays all outlets for admin with no choice', () => {
    expect(render(admin, null, 'peak')).toContain('peak name=ALL req=-')
  })
  it('hands Unduh data and Shift the active outlet for their export names, next to the raw choice for requests', () => {
    expect(render(manager(['o1']), null, 'export')).toContain('export active=o1 req=-')
    expect(render(manager(['o1']), null, 'shifts')).toContain('shifts active=o1 req=-')
    expect(render(admin, null, 'export')).toContain('export active=ALL req=-')
    expect(render(admin, 'o2', 'shifts')).toContain('shifts active=o2 req=o2')
  })
})

describe('Reports hub header and chooser', () => {
  it('titles a report page with its own name and offers Pilih laporan instead of a tab strip', () => {
    const html = render(admin, null, 'shifts')
    expect(html).toContain('>Shift</h2>')
    expect(html).toContain('Pilih laporan')
    expect(html).toContain('data-report="shifts"')
    expect(html).not.toContain('role="tablist"')
  })
  it('shows the grouped chooser for a bare #/laporan', () => {
    Object.assign(s, { user: admin, chosen: null, tab: 'export', path: ['laporan'] })
    const html = renderToStaticMarkup(<Reports />)
    expect(html).toContain('>Pilih laporan</h2>')
    expect(html).toContain('Transaksi dan kasir')
    expect(html).toContain('data-tab-key="export"')
    expect(html).toContain('href="#/laporan/shift"')
    expect(html).not.toContain('export active=')
  })
})
