import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { WarehouseStockRow } from '@mandalika/api'

const stockRows: WarehouseStockRow[] = [
  { productId: 'p1', productName: 'Melati', variantSize: '50 ml', sku: 'M-50', stock: 4, parLevel: null, maxLevel: 50 },
  { productId: 'p2', productName: 'Mawar', variantSize: '50 ml', sku: 'R-50', stock: 8, parLevel: 10, maxLevel: null },
  { productId: 'p3', productName: 'Kamboja', variantSize: '50 ml', sku: 'K-50', stock: 20, parLevel: 10, maxLevel: 15 },
]

// Registration order inside the view: stock, last counted, outlets, stock health.
const polled: Array<{ fetcher: () => Promise<unknown>; deps: unknown[] }> = []
const getStockHealth = vi.fn(async () => ({ data: [], deadDays: 90, savedDeadDays: 90, windowDays: 30 }))

vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: (fetcher: () => Promise<unknown>, deps: unknown[]) => {
    const i = polled.length % 4
    polled.push({ fetcher, deps })
    const data = i === 0 ? stockRows : i === 3 ? undefined : []
    return { data, error: null, loading: false, refetch: async () => {} }
  },
}))
vi.mock('../../api', () => ({ api: { getStockHealth: (...a: unknown[]) => getStockHealth(...(a as [])) } }))
vi.mock('../../ui/Toast', () => ({ useToast: () => () => {} }))
vi.mock('../../outlet', () => ({ useOptionalOutlet: () => null }))
vi.mock('../../lib/router/navigate', () => ({ navigate: () => {} }))

import { LocationStockView } from './LocationStockView'

const render = () => {
  polled.length = 0
  return renderToStaticMarkup(
    <LocationStockView location={{ kind: 'outlet', id: 'o1', name: 'BSD' }} onBack={() => {}} />,
  )
}

describe('LocationStockView health columns', () => {
  it('shows — in the new cells and keeps the rows while health is loading', () => {
    const html = render()
    expect(html).toContain('Melati')
    expect(html).not.toContain('Tidak ada hasil')
    expect(html).not.toContain('Stok mati</span>')
    // in transit + days of inventory + last counted (no data yet) all read —
    expect(html.match(/>—</g)?.length).toBeGreaterThanOrEqual(2)
    expect(html).toContain('Hanya stok mati')
  })

  it('registers the health read once, without deadDays until the user picks one', async () => {
    render()
    const health = polled.filter((_, i) => i % 4 === 3)
    expect(health).toHaveLength(1)
    expect(health[0].deps).toEqual(['outlet', 'o1', null])
    await health[0].fetcher()
    expect(getStockHealth).toHaveBeenCalledTimes(1)
    expect(getStockHealth.mock.calls[0]).toEqual([
      { locationType: 'outlet', locationId: 'o1' },
      { headers: { 'X-Outlet-Id': 'o1' } },
    ])
  })

  it('lists Maks right after PAR with its own box, filled from the stored value', () => {
    const html = render()
    const heads = [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])
    expect(heads).toEqual(['Varian / SKU', 'Stok', 'Dalam perjalanan', 'Hari persediaan', 'Terakhir dihitung', 'PAR', 'Maks', 'Aksi'])
    expect(html.match(/aria-label="Maks stok"/g)).toHaveLength(3)
    expect(html).toMatch(/aria-label="Maks stok"[^>]*value="50"|value="50"[^>]*aria-label="Maks stok"/)
  })

  it('keeps the stock badge red only for stock at or below PAR, whatever Maks says', () => {
    const html = render()
    const badge = (n: number) => new RegExp(`<span[^>]*class="[^"]*"[^>]*>${n}</span>`)
    expect(html.match(badge(8))?.[0]).toMatch(/danger|red/)
    expect(html.match(badge(20))?.[0]).not.toMatch(/danger|red/)
    expect(html.match(badge(4))?.[0]).not.toMatch(/danger|red/)
  })

  it('puts name, size and SKU in one first column with the count in the list title', () => {
    const html = render()
    expect(html).toContain('Melati 50 ml')
    expect(html).toContain('M-50')
    expect(html).toContain('Stok outlet')
    expect(html).toContain('(3)')
    expect(html).toContain('Cari produk atau SKU')
  })
})
