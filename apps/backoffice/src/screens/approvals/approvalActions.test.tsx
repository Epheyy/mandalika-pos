import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ApprovalQueueItem } from '@mandalika/api'

const fetchers: Array<() => Promise<unknown>> = []
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: (fetcher: () => Promise<unknown>) => {
    fetchers.push(fetcher)
    return { data: undefined, error: null, loading: true, refetch: async () => {} }
  },
}))
vi.mock('../../auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../api', () => ({ api: {} }))

import { ApprovalDetail } from './ApprovalDetail'
import { approveApprovalItem, loadApprovalDetail, rejectApprovalItem, type ApprovalApi } from './approvalActions'

const mk = (type: ApprovalQueueItem['type']): ApprovalQueueItem => ({
  type, id: 'doc-1', locationType: 'outlet', locationId: 'outlet-9', at: '2026-12-01T00:00:00Z', lines: 1, netDelta: 0,
})

const NAMES = [
  'getStockIo', 'getAdjustmentRequest', 'getStockCount',
  'approveStockIo', 'approveAdjustmentRequest', 'approveStockCount',
  'rejectStockIo', 'rejectAdjustmentRequest', 'rejectStockCount',
  'getStoreReturn', 'approveStoreReturn', 'rejectStoreReturn',
] as const

function stub() {
  const mocks = Object.fromEntries(NAMES.map((n) => [n, vi.fn(async () => ({}))])) as Record<(typeof NAMES)[number], ReturnType<typeof vi.fn>>
  const called = () => NAMES.filter((n) => mocks[n].mock.calls.length > 0)
  return { api: mocks as unknown as ApprovalApi, mocks, called }
}

const IO_OPTS = { headers: { 'X-Outlet-Id': 'outlet-9' } }

describe('approval detail routes each document type to its own API', () => {
  it('stock_io: loads, approves and rejects through the stock-io calls with the document outlet header', async () => {
    const s = stub()
    await loadApprovalDetail(s.api, mk('stock_io'))
    await approveApprovalItem(s.api, mk('stock_io'), 'ok', 'k1')
    await rejectApprovalItem(s.api, mk('stock_io'), 'no', 'k2')
    expect(s.called()).toEqual(['getStockIo', 'approveStockIo', 'rejectStockIo'])
    expect(s.mocks.getStockIo).toHaveBeenCalledWith('doc-1', IO_OPTS)
    expect(s.mocks.approveStockIo).toHaveBeenCalledWith('doc-1', { note: 'ok' }, 'k1', IO_OPTS)
    expect(s.mocks.rejectStockIo).toHaveBeenCalledWith('doc-1', { note: 'no' }, 'k2', IO_OPTS)
  })

  it('adjustment: uses the adjustment calls, body without pin', async () => {
    const s = stub()
    await loadApprovalDetail(s.api, mk('adjustment'))
    await approveApprovalItem(s.api, mk('adjustment'), '', 'k1')
    expect(s.called()).toEqual(['getAdjustmentRequest', 'approveAdjustmentRequest'])
    const body = s.mocks.approveAdjustmentRequest.mock.calls[0][1] as Record<string, unknown>
    expect(body).not.toHaveProperty('pin')
  })

  it('count: uses the count calls, body without pin', async () => {
    const s = stub()
    await loadApprovalDetail(s.api, mk('count'))
    await approveApprovalItem(s.api, mk('count'), 'x', 'k1')
    expect(s.called()).toEqual(['getStockCount', 'approveStockCount'])
    const body = s.mocks.approveStockCount.mock.calls[0][1] as Record<string, unknown>
    expect(body).not.toHaveProperty('pin')
    expect(body).toEqual({ note: 'x' })
  })

  it('store_return: loads, approves and rejects through the store-return calls, one key each, no outlet header', async () => {
    const s = stub()
    await loadApprovalDetail(s.api, mk('store_return'))
    await approveApprovalItem(s.api, mk('store_return'), 'ok', 'k1')
    await rejectApprovalItem(s.api, mk('store_return'), 'no', 'k2')
    expect(s.called()).toEqual(['getStoreReturn', 'approveStoreReturn', 'rejectStoreReturn'])
    expect(s.mocks.getStoreReturn).toHaveBeenCalledWith('doc-1')
    expect(s.mocks.approveStoreReturn).toHaveBeenCalledWith('doc-1', { note: 'ok' }, 'k1')
    expect(s.mocks.rejectStoreReturn).toHaveBeenCalledWith('doc-1', { note: 'no' }, 'k2')
  })

  it('ApprovalDetail fetches a stock_io item through getStockIo, not the count call', async () => {
    const s = stub()
    const mod = await import('../../api')
    Object.assign(mod.api, s.mocks)
    fetchers.length = 0
    renderToStaticMarkup(<ApprovalDetail item={mk('stock_io')} onClose={() => {}} onDone={() => {}} />)
    await fetchers[0]()
    expect(s.called()).toEqual(['getStockIo'])
    expect(s.mocks.getStockIo).toHaveBeenCalledWith('doc-1', IO_OPTS)
  })
})
