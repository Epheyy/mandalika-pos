import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  path: [] as string[],
  outletId: null as string | null,
  user: { role: 'admin', permissions: [] as string[] },
  tab: 'outlet',
}))
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: { data: [], meta: { total: 0 } }, error: null, loading: false, refetch: async () => {} }),
}))
vi.mock('../../lib/router/useListState', () => ({
  useListState: () => [{ tab: h.tab, status: '', q: '', hal: 1, per: 25 }, () => {}],
}))
vi.mock('../../lib/router/useRoute', () => ({ useRoute: () => ({ path: h.path }) }))
vi.mock('../../auth', () => ({ useAuth: () => ({ user: h.user }) }))
vi.mock('../../outlet', () => ({
  useOutlet: () => ({ outletId: h.outletId, allowCombined: true }),
  useActiveOutletId: () => h.outletId,
  useOptionalOutlet: () => null,
}))
vi.mock('../../api', () => ({ api: {} }))

import StoreReturns from './StoreReturnList'

describe('Retur ke Gudang list frame', () => {
  it('shows Retur outlet and Retur masuk as underline tabs for an admin', () => {
    h.tab = 'outlet'
    h.outletId = 'o1'
    h.user = { role: 'admin', permissions: [] }
    const html = renderToStaticMarkup(<StoreReturns />)
    expect(html).toContain('data-tab-key="outlet"')
    expect(html).toContain('data-tab-key="masuk"')
    expect(html).toContain('Retur outlet (0)')
    expect(html).toContain('0 retur')
  })
  it('without a chosen outlet the create button is described by its strip', () => {
    h.tab = 'outlet'
    h.outletId = null
    h.user = { role: 'admin', permissions: [] }
    const html = renderToStaticMarkup(<StoreReturns />)
    expect(html).toContain('Pilih satu outlet di kanan atas untuk membuat retur baru.')
    expect(html).toContain('aria-describedby="store-return-needs-outlet"')
    expect(html).toContain('id="store-return-needs-outlet"')
  })
  it('in the combined view a user without request_stock gets no create button, no strip and no description', () => {
    h.tab = 'outlet'
    h.outletId = null
    h.user = { role: 'cashier', permissions: [] }
    const html = renderToStaticMarkup(<StoreReturns />)
    expect(html).not.toContain('Buat retur')
    expect(html).not.toContain('store-return-needs-outlet')
    expect(html).not.toContain('aria-describedby')
  })
  it('hides the tab strip for a user with one view', () => {
    h.tab = 'outlet'
    h.outletId = 'o1'
    h.user = { role: 'cashier', permissions: ['request_stock'] }
    const html = renderToStaticMarkup(<StoreReturns />)
    expect(html).not.toContain('role="tablist"')
  })
  it('Retur masuk keeps its explanation as a strip, has no create button, and titles its list', () => {
    h.tab = 'masuk'
    h.outletId = null
    h.user = { role: 'admin', permissions: [] }
    const html = renderToStaticMarkup(<StoreReturns />)
    expect(html).toContain('Retur yang sudah dikirim dan menunggu diterima gudang.')
    expect(html).toContain('Retur masuk (0)')
    expect(html).not.toContain('Buat retur')
    expect(html).not.toContain('store-return-needs-outlet')
  })
  it('keeps an inventory-only manager on the list for a direct create link', () => {
    h.user = { role: 'manager', permissions: ['manage_inventory'] }
    h.tab = 'outlet'
    h.outletId = 'o1'
    h.path = ['retur-gudang', 'baru']
    try {
      const html = renderToStaticMarkup(<StoreReturns />)
      expect(html).toContain('Retur outlet (0)')
      expect(html).not.toContain('Buat retur')
      expect(html).not.toContain('Simpan draf')
    } finally {
      h.path = []
    }
  })
})
