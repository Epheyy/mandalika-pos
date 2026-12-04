import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// The Cakupan line names the outlet the screen's data is scoped to (the provider's active outlet), not the raw choice.
const s = vi.hoisted(() => ({ outlet: null as null | { outletId: string | null; activeOutletId: string | null; outlets: { id: string; name: string }[] } }))
vi.mock('../outlet', () => ({ useOptionalOutlet: () => s.outlet }))

import { FilterBar } from './FilterBar'

const outlets = [{ id: 'o1', name: 'Outlet Satu' }, { id: 'o2', name: 'Outlet Dua' }]
const scopeLine = (outlet: typeof s.outlet) => {
  s.outlet = outlet
  return renderToStaticMarkup(<FilterBar.Scope />)
}

describe('FilterBar.Scope', () => {
  it('names the home outlet of a Manajer with no choice', () => {
    expect(scopeLine({ outletId: null, activeOutletId: 'o1', outlets })).toContain('Cakupan: Outlet Satu · mengikuti pilihan di header')
  })
  it('names the chosen outlet', () => {
    expect(scopeLine({ outletId: 'o2', activeOutletId: 'o2', outlets })).toContain('Cakupan: Outlet Dua · mengikuti')
  })
  it('reads Semua outlet for the combined view and without a provider', () => {
    expect(scopeLine({ outletId: null, activeOutletId: null, outlets })).toContain('Cakupan: Semua outlet · mengikuti')
    expect(scopeLine(null)).toContain('Cakupan: Semua outlet · mengikuti')
  })
  it('reads Outlet terpilih for an id missing from the list', () => {
    expect(scopeLine({ outletId: null, activeOutletId: 'zz', outlets })).toContain('Cakupan: Outlet terpilih · mengikuti')
  })
})
