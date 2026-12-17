import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet, Shift } from '@mandalika/api'

const polled = vi.hoisted(() => ({ data: [] as unknown[] }))
vi.mock('../../hooks/usePolledQuery', () => ({ usePolledQuery: () => ({ data: polled.data, error: null, loading: false, refetch: async () => {} }) }))

import { ShiftsTab } from './ShiftsTab'

const outlets = [{ id: 'o1', name: 'Outlet Satu' }, { id: 'o2', name: 'Outlet Dua' }] as Outlet[]
const tab = (outletId: string | null, activeOutletId: string | null, list: Outlet[] = outlets) =>
  renderToStaticMarkup(<ShiftsTab today="2026-11-30" canViewOrders dateFrom="2026-11-01" dateTo="2026-11-30" outletId={outletId} activeOutletId={activeOutletId} outlets={list} />)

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

const shift = (id: string, status: 'open' | 'closed', totalSales: number, totalOrders: number) =>
  ({ id, outletId: 'o1', cashierName: 'Rey', status, startingCash: 0, openedAt: '2026-11-02T01:00:00Z', closedAt: status === 'closed' ? '2026-11-02T09:00:00Z' : null, totalSales, totalOrders, totalRefunds: 0 }) as unknown as Shift

describe('ShiftsTab summary tiles', () => {
  it('lists Jumlah shift first and names the closed-only totals', () => {
    polled.data = [shift('s1', 'closed', 500000, 7), shift('s2', 'open', 0, 0)]
    const html = tab('o1', 'o1')
    const at = (t: string) => html.indexOf(t)
    expect(at('Jumlah shift')).toBeGreaterThan(-1)
    expect(at('Jumlah shift')).toBeLessThan(at('Penjualan shift ditutup'))
    expect(at('Penjualan shift ditutup')).toBeLessThan(at('Transaksi shift ditutup'))
    expect(at('Transaksi shift ditutup')).toBeLessThan(at('Refund penjualan shift'))
    expect(html).toContain('Mengikuti shift yang membuat penjualan.')
  })
  it('says how many shifts are still open, and nothing when none are', () => {
    polled.data = [shift('s1', 'closed', 500000, 7), shift('s2', 'open', 0, 0)]
    expect(tab('o1', 'o1')).toContain('1 shift masih buka.')
    polled.data = [shift('s1', 'closed', 500000, 7)]
    expect(tab('o1', 'o1')).not.toContain('masih buka')
  })
  it('titles the list and keeps the CSV button in it', () => {
    polled.data = [shift('s1', 'closed', 500000, 7)]
    const html = tab('o1', 'o1')
    expect(html).toContain('Shift pada rentang tanggal')
    expect(html.indexOf('Shift pada rentang tanggal')).toBeLessThan(html.indexOf('Unduh CSV'))
  })
})

describe('ShiftsTab empty export', () => {
  it('says why Unduh CSV is off with no shifts', () => {
    polled.data = []
    expect(tab('o1', 'o1')).toContain('Tidak ada shift untuk diunduh.')
  })
})
