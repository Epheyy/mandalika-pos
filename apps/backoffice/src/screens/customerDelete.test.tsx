import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Customer, Order } from '@mandalika/api'

const h = vi.hoisted(() => ({ role: 'admin', tableCanDelete: false }))
vi.mock('../auth', () => ({ useAuth: () => ({ user: { role: h.role, permissions: ['manage_customers'] } }) }))
vi.mock('../outlet', () => ({ useOutlet: () => ({ outletId: '' }) }))
vi.mock('../api', () => ({ api: {} }))
vi.mock('../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: undefined, error: null, loading: true, refetch: async () => {} }),
}))
vi.mock('../hooks/useCachedList', () => ({ useCachedList: () => ({ data: [] }) }))
vi.mock('../lib/router/useListState', () => ({ useListState: () => [{ q: '', urut: 'belanja', tag: '', segmen: '', hal: 1, per: 25 }, () => {}] }))
vi.mock('../lib/router/useRoute', () => ({ useRoute: () => ({ path: ['pelanggan', 'daftar'] }) }))
vi.mock('../lib/router/useScreenTabs', () => ({ useScreenTabs: () => ({ tab: 'daftar', setTab: () => {} }) }))
vi.mock('../lib/productCatalogue', () => ({ productCatalogue: {}, activeProducts: () => [] }))
vi.mock('./customers/CustomersTable', () => ({
  CustomersTable: (p: { onDelete?: unknown }) => {
    h.tableCanDelete = p.onDelete !== undefined
    return null
  },
}))
vi.mock('../ui/ConfirmDialog', () => ({ ConfirmDialog: (p: { consequence: string }) => <p>{p.consequence}</p> }))

import Customers from './Customers'
import { OrderStatusCell } from './Orders'
import { DetailHeader } from './customers/CustomerDetailSections'

const customer = { id: 'c1', name: 'Dewi', phone: '0811' } as unknown as Customer

describe('deleting a customer', () => {
  beforeEach(() => { h.role = 'admin' })

  it('is offered to the admin only', () => {
    renderToStaticMarkup(<Customers />)
    expect(h.tableCanDelete).toBe(true)
    h.role = 'manager'
    renderToStaticMarkup(<Customers />)
    expect(h.tableCanDelete).toBe(false)
  })

  it('has no button on the detail page without the right', () => {
    const header = (onDelete?: () => void) => renderToStaticMarkup(<DetailHeader customer={customer} onEdit={() => {}} onDelete={onDelete} />)
    expect(header(() => {})).toContain('Hapus pelanggan Dewi')
    expect(header()).not.toContain('Hapus pelanggan')
  })

  it('says what is removed and what stays', () => {
    expect(renderToStaticMarkup(<Customers />)).toContain(
      'Telepon, email, tanggal lahir, catatan, tag, poin, dan kode diskon pribadi dihapus, juga dari data ganda yang sudah digabung. Nama tetap ada di transaksi dan struk lama. Tindakan ini tidak bisa dibatalkan.',
    )
  })

  it('marks a sale that was stored without its customer', () => {
    const order = (extra: Partial<Order>) => ({ status: 'completed', ...extra }) as unknown as Order
    const html = renderToStaticMarkup(<OrderStatusCell order={order({ customerWarningReason: 'customer_deleted' })} />)
    expect(html).toContain('⚠ Pelanggan')
    expect(html).toContain('title="Pelanggan sudah dihapus.')
    expect(renderToStaticMarkup(<OrderStatusCell order={order({})} />)).not.toContain('⚠ Pelanggan')
  })
})
