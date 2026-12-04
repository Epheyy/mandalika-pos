import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// The Cakupan line names the outlet the screen's data is scoped to (the provider's active outlet), not the raw choice.
type Ctx = { outletId: string | null; activeOutletId: string | null; activeOutletName: string | null }
const s = vi.hoisted(() => ({ outlet: null as null | Ctx }))
vi.mock('../outlet', () => ({ useOptionalOutlet: () => s.outlet }))

import { FilterBar } from './FilterBar'

const scopeLine = (outlet: Ctx | null) => {
  s.outlet = outlet
  return renderToStaticMarkup(<FilterBar.Scope />)
}

describe('FilterBar.Scope', () => {
  it('names the home outlet of a Manajer with no choice', () => {
    expect(scopeLine({ outletId: null, activeOutletId: 'o1', activeOutletName: 'Outlet Satu' })).toContain('Cakupan: Outlet Satu · mengikuti pilihan di header')
  })
  it('names the chosen outlet', () => {
    expect(scopeLine({ outletId: 'o2', activeOutletId: 'o2', activeOutletName: 'Outlet Dua' })).toContain('Cakupan: Outlet Dua · mengikuti')
  })
  it('reads Semua outlet for the combined view and without a provider', () => {
    expect(scopeLine({ outletId: null, activeOutletId: null, activeOutletName: null })).toContain('Cakupan: Semua outlet · mengikuti')
    expect(scopeLine(null)).toContain('Cakupan: Semua outlet · mengikuti')
  })
  it('reads Outlet terpilih while the active outlet has no known name', () => {
    expect(scopeLine({ outletId: null, activeOutletId: 'o1', activeOutletName: null })).toContain('Cakupan: Outlet terpilih · mengikuti')
  })
})
