import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  state: { outlet: '', jenis: '', hal: 1, per: 25 },
  data: undefined as unknown,
}))
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: h.data, error: null, loading: false, refetch: async () => {} }),
}))
vi.mock('../../lib/router/useListState', () => ({ useListState: () => [h.state, () => {}] }))
vi.mock('../../outlet', () => ({
  useOutlet: () => ({ outletId: null, activeOutletId: null, activeOutletName: null, outlets: [] }),
  useOptionalOutlet: () => null,
}))
vi.mock('../../auth', () => ({ useAuth: () => ({ user: { id: 'admin', role: 'admin' } }) }))
vi.mock('../../api', () => ({ api: {} }))
vi.mock('./ApprovalDetail', () => ({ ApprovalDetail: () => null }))

import ApprovalQueue from './ApprovalQueue'

const item = { type: 'adjustment', id: 'a1', number: 'ADJ-1', locationType: 'outlet', locationName: 'BSD', at: '2026-12-01T10:00:00Z', lines: 2, netDelta: -3 }
const render = (data: unknown, state = { outlet: '', jenis: '', hal: 1, per: 25 }) => {
  h.data = data
  h.state = state
  return renderToStaticMarkup(<ApprovalQueue />)
}

describe('ApprovalQueue frame', () => {
  it('shows the unfiltered pending count under the title and the filtered count in the list title', () => {
    const html = render({ data: [item], meta: { total: 1, page: 1 }, pendingCount: 3 })
    expect(html).toContain('3 menunggu')
    expect(html).toContain('Menunggu persetujuan (1)')
  })
  it('keeps the self-approval rule in a strip and adds the warehouse note only with an outlet filter', () => {
    const plain = render({ data: [item], meta: { total: 1, page: 1 }, pendingCount: 3 })
    expect(plain).toContain('Pengaju tidak dapat menyetujui pengajuannya sendiri.')
    expect(plain).not.toContain('Dokumen gudang tidak tampil')
    const scoped = render({ data: [item], meta: { total: 1, page: 1 }, pendingCount: 3 }, { outlet: '11111111-1111-4111-8111-111111111111', jenis: '', hal: 1, per: 25 })
    expect(scoped).toContain('Dokumen gudang tidak tampil saat satu outlet dipilih.')
  })
  it('labels the filters above the fields', () => {
    const html = render({ data: [item], meta: { total: 1, page: 1 }, pendingCount: 3 })
    expect(html.match(/data-field-above=""/g)).toHaveLength(2)
  })
  it('says why the queue is empty, and mentions filters only when one is set', () => {
    const empty = { data: [], meta: { total: 0, page: 1 }, pendingCount: 0 }
    expect(render(empty)).toContain('muncul di sini')
    expect(render(empty, { outlet: '', jenis: 'count', hal: 1, per: 25 })).toContain('cocok dengan filter')
  })
})
