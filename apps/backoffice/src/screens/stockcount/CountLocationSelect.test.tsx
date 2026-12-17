import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Outlet, Warehouse } from '@mandalika/api'
import { canCountWarehouse } from '../../lib/navAccess'
import { CountLocationSelect } from './CountLocationSelect'

const outlets = [{ id: 'o1', name: 'Outlet Satu' }] as Outlet[]
const warehouses = [{ id: 'w1', name: 'Gudang Pusat' }] as Warehouse[]
const render = (user: { role: string; permissions: string[] }) =>
  renderToStaticMarkup(<CountLocationSelect outlets={outlets} warehouses={warehouses} canWarehouse={canCountWarehouse(user)} value="" onChange={() => {}} />)

describe('new count: where it can be taken', () => {
  it('offers no Gudang group to a Semua Outlet manager who only holds manage_stock_count, but still lists the outlets', () => {
    const html = render({ role: 'manager', permissions: ['manage_stock_count'] })
    expect(html).not.toContain('label="Gudang"')
    expect(html).not.toContain('Gudang Pusat')
    expect(html).toContain('Outlet Satu')
  })
  it('offers the Gudang group with manage_inventory as well', () => {
    const html = render({ role: 'manager', permissions: ['manage_stock_count', 'manage_inventory'] })
    expect(html).toContain('label="Gudang"')
    expect(html).toContain('Gudang Pusat')
  })
  it('offers it to an admin', () => {
    const html = render({ role: 'admin', permissions: [] })
    expect(html).toContain('Gudang Pusat')
  })
  it('preselects nothing', () => {
    expect(render({ role: 'manager', permissions: ['manage_stock_count'] })).not.toMatch(/<option[^>]*value="[ow]:[^"]*"[^>]*selected/)
  })
})
