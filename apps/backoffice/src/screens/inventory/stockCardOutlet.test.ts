import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@mandalika/api'
import { outletOpts } from '../stockio/outletOpts'

// Kartu Stok at an outlet other than the active one must name it: the server reads the outlet from X-Outlet-Id.
describe('Kartu Stok calls name their outlet', () => {
  const run = async (call: (api: ReturnType<typeof createClient>) => Promise<unknown>, body: BodyInit, type: string) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: { 'Content-Type': type } }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      await call(createClient({ baseUrl: 'http://x', getToken: () => 't', getOutletId: () => 'ACTIVE' }))
      return (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    } finally {
      vi.unstubAllGlobals()
    }
  }
  const json = JSON.stringify({ data: [] })
  const p = { locationType: 'outlet' as const, locationId: 'X' }

  it('listStockMovements sends X-Outlet-Id from the options', async () => {
    const h = await run((api) => api.listStockMovements(p, outletOpts('X')), json, 'application/json')
    expect(h['X-Outlet-Id']).toBe('X')
  })
  it('exportStockMovements sends X-Outlet-Id from the options', async () => {
    const h = await run((api) => api.exportStockMovements(p, outletOpts('X')), 'a,b', 'text/csv')
    expect(h['X-Outlet-Id']).toBe('X')
  })
  it('listMovementSkus sends X-Outlet-Id from the options', async () => {
    const h = await run((api) => api.listMovementSkus({ ...p, q: 'mu' }, outletOpts('X')), json, 'application/json')
    expect(h['X-Outlet-Id']).toBe('X')
  })
  it('without options the active outlet is sent, as before', async () => {
    const h = await run((api) => api.listStockMovements(p), json, 'application/json')
    expect(h['X-Outlet-Id']).toBe('ACTIVE')
  })
})
