import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const report = {
  data: [
    { orderId: 'o1', orderNumber: 'ORD-1', promotionId: 'p1', promotionName: 'Putar Hadiah', promotionType: 'spin_wheel', productId: 'x1', productName: 'Melati', variantSize: '30ml', quantity: 2, valueGivenAway: 200000, createdAt: '2026-12-01T03:00:00Z' },
    { orderId: 'o2', orderNumber: 'ORD-2', promotionId: 'p2', promotionName: 'Beli 2 Gratis 1', promotionType: 'buy_x_get_y', productId: 'x2', productName: 'Mawar', variantSize: '50ml', quantity: 1, valueGivenAway: 60000, createdAt: '2026-12-01T04:00:00Z' },
  ],
  summary: {
    totalValue: 260000,
    totalItems: 3,
    totalOrders: 2,
    byPromotion: [{ promotionId: 'p1', promotionName: 'Putar Hadiah', promotionType: 'spin_wheel', value: 200000, items: 2 }],
    byProduct: [],
  },
  meta: { total: 2, page: 1, limit: 50 },
}

// The URL state the tab reads; a test sets `jenis` to stand in for the user's pick.
let urlState: Record<string, string | number> = { promo: '', produk: '', jenis: '', hal: 1 }
const setState = vi.fn()
const listPromoRewardGrants = vi.fn(async (..._a: unknown[]) => report)
const fetchers: Array<() => Promise<unknown>> = []

vi.mock('../../lib/router/useListState', () => ({ useListState: () => [urlState, setState] }))
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: (fetcher: () => Promise<unknown>) => {
    fetchers.push(fetcher)
    // Registration order: promotions, then the report.
    const isReport = fetchers.length % 2 === 0
    return { data: isReport ? report : [], error: null, loading: false, refetch: async () => {} }
  },
}))
vi.mock('../../hooks/useCachedList', () => ({ useCachedList: () => ({ data: [] }) }))
vi.mock('../../lib/productCatalogue', () => ({ productCatalogue: {} }))
vi.mock('../../api', () => ({ api: { listPromotions: async () => [], listPromoRewardGrants: (...a: unknown[]) => listPromoRewardGrants(...a) } }))

import { PromoGrantsTab } from './PromoGrantsTab'

const render = (dateFrom = '2026-12-01') => {
  fetchers.length = 0
  return renderToStaticMarkup(<PromoGrantsTab dateFrom={dateFrom} dateTo="2026-12-04" outletId="all" today="2026-12-04" scope="Semua outlet" canViewOrders />)
}

describe('PromoGrantsTab', () => {
  it('uses the same promotion names in the Jenis filter and the report', () => {
    const out = render()
    expect(out).toContain('aria-label="Jenis"')
    const select = out.match(/<select[^>]*aria-label="Jenis"[\s\S]*?<\/select>/)?.[0] ?? ''
    expect([...select.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]])).toEqual([
      ['', 'Semua jenis'],
      ['buy_x_get_y', 'Beli-Gratis'],
      ['bundle', 'Paket Bundel'],
      ['spin_wheel', 'Spin Wheel'],
    ])
  })

  it('asks for every type until one is picked', async () => {
    urlState = { promo: '', produk: '', jenis: '', hal: 1 }
    listPromoRewardGrants.mockClear()
    render()
    await fetchers[1]()
    expect(listPromoRewardGrants).toHaveBeenCalledTimes(1)
    expect(listPromoRewardGrants.mock.calls[0][0]).toMatchObject({ promotionType: undefined })
  })

  it('sends promotionType spin_wheel when Spin Wheel is picked, and shows the type per row', async () => {
    urlState = { promo: '', produk: '', jenis: 'spin_wheel', hal: 1 }
    listPromoRewardGrants.mockClear()
    const out = render()
    await fetchers[1]()
    expect(listPromoRewardGrants.mock.calls[0][0]).toMatchObject({ promotionType: 'spin_wheel', dateFrom: '2026-12-01', dateTo: '2026-12-04', outletId: 'all' })
    expect(out).toMatch(/<option value="spin_wheel"[^>]*selected/)
    expect(out).toContain('>Jenis</th>')
    // Jenis column of the detail rows and the type next to the Per Promosi row.
    expect(out.match(/<tbody[\s\S]*<\/tbody>/)?.[0]).toContain('Spin Wheel')
    expect(out.match(/<tbody[\s\S]*<\/tbody>/)?.[0]).toContain('Beli-Gratis')
    expect(out.match(/<ol[\s\S]*?<\/ol>/)?.[0]).toContain('Spin Wheel')
  })

  it('does not query or display the report for a reversed range', () => {
    const out = render('2026-12-05')
    expect(out).toContain('data-testid="range-error"')
    expect(out).not.toContain('Rincian hadiah')
    expect(fetchers).toHaveLength(1)
  })

  it('retains IDs absent from the current catalogues and passes the page to the API', async () => {
    const promo = '00000000-0000-4000-8000-000000000001'
    const produk = '00000000-0000-4000-8000-000000000002'
    urlState = { promo, produk, jenis: 'bundle', hal: 2 }
    listPromoRewardGrants.mockClear()
    const out = render()
    expect(out).toContain('Promosi terpilih')
    expect(out).toContain('Produk terpilih')
    await fetchers[1]()
    expect(listPromoRewardGrants.mock.calls[0][0]).toMatchObject({
      promotionId: promo, productId: produk, promotionType: 'bundle', page: 2, limit: 50,
    })
  })

  it('reads an unknown jenis in the URL as all types', async () => {
    urlState = { promo: '', produk: '', jenis: 'nope', hal: 1 }
    listPromoRewardGrants.mockClear()
    render()
    await fetchers[1]()
    expect(listPromoRewardGrants.mock.calls[0][0]).toMatchObject({ promotionType: undefined })
  })
})
