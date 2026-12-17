import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet } from '@mandalika/api'

const outlets: Outlet[] = [
  { id: 'o1', name: 'Outlet Baru', code: 'NEW1', isActive: false, timezone: 'Asia/Jakarta', createdAt: '2026-11-24T00:00:00Z', setupPending: true },
  { id: 'o2', name: 'Outlet Lama', code: 'OLD1', isActive: true, timezone: 'Asia/Jakarta', createdAt: '2026-11-24T00:00:00Z', setupPending: false },
]

const warehouses = [{ id: 'w1', name: 'Gudang Pusat', code: 'WH1', isActive: true }]
// LocationsSection asks for the outlets first, then the warehouses.
let calls = 0
vi.mock('../../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: calls++ % 2 === 0 ? outlets : warehouses, error: null, loading: false, refetch: async () => {} }),
}))
vi.mock('../../outlet', () => ({ useOutlet: () => ({ refreshOutlets: () => {} }) }))
const auth = vi.hoisted(() => ({ user: { role: 'admin', permissions: [] as string[], outletIds: ['o2'] } }))
vi.mock('../../auth', () => ({ useAuth: () => auth }))
vi.mock('../../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api')>()) }))

import { LocationsSection } from './LocationsSection'

describe('LocationsSection ERP setup badge', () => {
  const html = renderToStaticMarkup(<LocationsSection />)

  it('marks an outlet created by the ERP that is not set up yet', () => {
    expect(html.match(/Dari ERP · belum diatur/g)).toHaveLength(1)
  })

  it('shows the badge next to the pending outlet only', () => {
    const pending = html.indexOf('Outlet Baru')
    const badge = html.indexOf('Dari ERP · belum diatur')
    const other = html.indexOf('Outlet Lama')
    expect(badge).toBeGreaterThan(pending)
    expect(badge).toBeLessThan(other)
  })

  it('titles the cards with their counts and carries the save timing beside the controls', () => {
    expect(html).toContain('Outlet (2)')
    expect(html).toContain('Gudang (1)')
    expect(html).toContain('Tambah outlet')
    expect(html).toContain('Tambah gudang')
    expect(html.match(/Disimpan langsung/g)).toHaveLength(2)
  })

  it('writes each outlet state as a word in the same row as its switch', () => {
    const rows = html.split('Status outlet ')
    // rows[1] ends with the first outlet's switch, rows[2] with the second's: the word precedes each switch.
    expect(rows[0]).toMatch(/>Nonaktif<\/span>(?:(?!>Aktif<)[^])*$/)
    expect(rows[1]).toMatch(/>Aktif<\/span>(?:(?!>Nonaktif<)[^])*$/)
    expect(html.match(/>Nonaktif</g)).toHaveLength(1)
  })
})

describe('Location controls follow write grants and coverage', () => {
  it.each([
    ['manage_settings', false, false],
    ['manage_outlets', true, false],
    ['manage_inventory', false, true],
    ['manage_stock_count', false, false],
  ] as const)('limits controls for %s', (grant, editOutlets, editWarehouses) => {
    const user = auth.user
    try {
      auth.user = { ...user, role: 'manager', permissions: ['manage_settings', grant] }
      const html = renderToStaticMarkup(<LocationsSection />)
      expect(html).toContain('Outlet Baru')
      expect(html).toContain('Gudang Pusat')
      expect(html).not.toContain('Edit outlet Outlet Baru')
      expect(html).not.toContain('Status outlet Outlet Baru')
      for (const label of ['Tambah outlet', 'Edit outlet Outlet Lama', 'Status outlet Outlet Lama']) {
        expect(html.includes(label)).toBe(editOutlets)
      }
      for (const label of ['Tambah gudang', 'Edit gudang Gudang Pusat', 'Hapus gudang Gudang Pusat']) {
        expect(html.includes(label)).toBe(editWarehouses)
      }
    } finally {
      auth.user = user
    }
  })
})
