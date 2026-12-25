import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Customer, Order } from '@mandalika/api'

const h = vi.hoisted(() => ({
  role: 'admin', path: ['pelanggan', 'daftar'], tableCanDelete: false, pageCanDelete: false,
}))
vi.mock('../auth', () => ({ useAuth: () => ({ user: { role: h.role, permissions: ['manage_customers'] } }) }))
vi.mock('../outlet', () => ({ useOutlet: () => ({ outletId: '' }) }))
vi.mock('../api', () => ({ api: {} }))
vi.mock('../hooks/usePolledQuery', () => ({
  usePolledQuery: () => ({ data: undefined, error: null, loading: true, refetch: async () => {} }),
}))
vi.mock('../hooks/useCachedList', () => ({ useCachedList: () => ({ data: [] }) }))
vi.mock('../lib/router/useListState', () => ({ useListState: () => [{ q: '', urut: 'belanja', tag: '', segmen: '', hal: 1, per: 25 }, () => {}] }))
vi.mock('../lib/router/useRoute', () => ({ useRoute: () => ({ path: h.path }) }))
vi.mock('../lib/router/useScreenTabs', () => ({ useScreenTabs: () => ({ tab: 'daftar', setTab: () => {} }) }))
vi.mock('../lib/productCatalogue', () => ({ productCatalogue: {}, activeProducts: () => [] }))
vi.mock('./customers/CustomersTable', () => ({
  CustomersTable: (p: { onDelete?: unknown }) => {
    h.tableCanDelete = p.onDelete !== undefined
    return null
  },
}))
vi.mock('./customers/CustomerDetail', () => ({
  default: (p: { onDelete?: unknown }) => {
    h.pageCanDelete = p.onDelete !== undefined
    return null
  },
}))
vi.mock('../ui/ConfirmDialog', () => ({ ConfirmDialog: (p: { consequence: string }) => <p>{p.consequence}</p> }))

import Customers from './Customers'
import { OrderStatusCell } from './Orders'
import { DetailHeader } from './customers/CustomerDetailSections'

const customer = { id: 'c1', name: 'Dewi', phone: '0811' } as unknown as Customer

describe('deleting a customer', () => {
  beforeEach(() => {
    h.role = 'admin'
    h.path = ['pelanggan', 'daftar']
  })

  it('is offered to the admin only', () => {
    renderToStaticMarkup(<Customers />)
    expect(h.tableCanDelete).toBe(true)
    h.role = 'manager'
    renderToStaticMarkup(<Customers />)
    expect(h.tableCanDelete).toBe(false)
  })

  it('is offered to the admin only on the customer page', () => {
    h.path = ['pelanggan', 'daftar', '00000000-0000-4000-8000-000000000001']
    renderToStaticMarkup(<Customers />)
    expect(h.pageCanDelete).toBe(true)
    h.role = 'manager'
    renderToStaticMarkup(<Customers />)
    expect(h.pageCanDelete).toBe(false)
  })

  it('has no button in the list without the right', async () => {
    const { CustomersTable } = await vi.importActual<typeof import('./customers/CustomersTable')>('./customers/CustomersTable')
    const row = { ...customer, visitCount: 0, totalSpent: 0, points: 0 }
    const table = (onDelete?: () => void) => renderToStaticMarkup(
      <CustomersTable rows={[row]} loading={false} showPoints={false} filtered={false}
        onManageSegments={() => {}} onOpen={() => {}} onEdit={() => {}} onDelete={onDelete} />,
    )
    expect(table(() => {})).toContain('Hapus Dewi')
    expect(table()).toContain('Ubah Dewi')
    expect(table()).not.toContain('Hapus Dewi')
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
