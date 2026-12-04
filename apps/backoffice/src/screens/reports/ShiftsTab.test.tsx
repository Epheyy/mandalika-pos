import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet } from '@mandalika/api'

vi.mock('../../hooks/usePolledQuery', () => ({ usePolledQuery: () => ({ data: [], error: null, loading: false, refetch: async () => {} }) }))

import { ShiftsTab } from './ShiftsTab'

const outlets = [{ id: 'o1', name: 'Outlet Satu' }, { id: 'o2', name: 'Outlet Dua' }] as Outlet[]
const tab = (outletId: string | null, activeOutletId: string | null, list: Outlet[] = outlets) =>
  renderToStaticMarkup(<ShiftsTab dateFrom="2026-11-01" dateTo="2026-11-30" outletId={outletId} activeOutletId={activeOutletId} outlets={list} />)

describe('ShiftsTab export summary', () => {
  it('names the active outlet when the raw choice is empty (Manajer with no choice)', () => {
    expect(tab(null, 'o1')).toContain('Filter: Outlet Satu; dari 2026-11-01; sampai 2026-11-30')
  })
  it('names the chosen outlet, and Semua outlet for the combined view', () => {
    expect(tab('o2', 'o2')).toContain('Filter: Outlet Dua;')
    expect(tab(null, null)).toContain('Filter: Semua outlet;')
  })
  it('reads Outlet terpilih, never the raw id, while the outlet list is loading', () => {
    const html = tab(null, 'o1', [])
    expect(html).toContain('Filter: Outlet terpilih;')
    expect(html).not.toContain('Filter: o1;')
  })
})
