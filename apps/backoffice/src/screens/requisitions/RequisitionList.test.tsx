import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  outletId: null as string | null,
  user: { role: 'admin', permissions: [] as string[] },
  data: { data: [] as unknown[], meta: { total: 0 } },
}))
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: h.data, error: null, loading: false, refetch: async () => {} }),
}))
vi.mock('../../lib/router/useListState', () => ({ useListState: () => [{ status: '', hal: 1, per: 25 }, () => {}] }))
vi.mock('../../lib/router/useRoute', () => ({ useRoute: () => ({ path: [] }) }))
vi.mock('../../auth', () => ({ useAuth: () => ({ user: h.user }) }))
vi.mock('../../outlet', () => ({
  useOutlet: () => ({ outletId: h.outletId, allowCombined: true }),
  useActiveOutletId: () => h.outletId,
  useOptionalOutlet: () => null,
}))
vi.mock('../../api', () => ({ api: {} }))

import Requisitions from './RequisitionList'

describe('Permintaan Barang list frame', () => {
  it('with the combined view explains the disabled button and points it at the strip', () => {
    h.outletId = null
    const html = renderToStaticMarkup(<Requisitions />)
    expect(html).toContain('Pilih satu outlet di kanan atas untuk membuat permintaan baru.')
    expect(html).toContain('id="requisition-needs-outlet"')
    expect(html).toContain('aria-describedby="requisition-needs-outlet"')
    expect(html).toContain('title="Pilih outlet dulu"')
    expect(html).toContain('disabled=""')
  })
  it('with one outlet there is no strip and the button is not described', () => {
    h.outletId = 'o1'
    const html = renderToStaticMarkup(<Requisitions />)
    expect(html).not.toContain('requisition-needs-outlet')
    expect(html).not.toContain('Pilih satu outlet')
  })
  it('in the combined view a user without request_stock gets no create button, no strip and no description', () => {
    h.outletId = null
    h.user = { role: 'cashier', permissions: [] }
    const html = renderToStaticMarkup(<Requisitions />)
    expect(html).not.toContain('Permintaan Baru')
    expect(html).not.toContain('requisition-needs-outlet')
    expect(html).not.toContain('aria-describedby')
    h.user = { role: 'admin', permissions: [] }
  })
  it('puts the count under the title and in the list title, and explains the empty list', () => {
    h.outletId = 'o1'
    const html = renderToStaticMarkup(<Requisitions />)
    expect(html).toContain('0 permintaan')
    expect(html).toContain('Daftar permintaan (0)')
    expect(html).toContain('Belum ada permintaan barang')
    expect(html).toContain('Buat permintaan baru')
  })
})
