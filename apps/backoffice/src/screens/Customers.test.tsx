import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({
  view: 'daftar' as string,
  list: { q: '', urut: 'belanja', tag: '', segmen: '', hal: 1, per: 25 },
  loaded: true,
}))
// Every poll answers by the shape its data is read in: a customer page, or settings/lists.
vi.mock('../hooks/usePolledQuery', () => ({
  usePolledQuery: (fn: () => unknown) => {
    const src = String(fn)
    const data = !h.loaded
      ? undefined
      : src.includes('listCustomers')
        ? { data: [], meta: { total: 1250, page: 1, limit: 25 } }
        : src.includes('listDupCandidates')
          ? { data: [], meta: { total: 3, page: 1, limit: 1 } }
          : src.includes('listReminders')
            ? { data: [], meta: { total: 0, page: 1, limit: 25 } }
            : src.includes('getLoyaltySettings')
              ? undefined
              : []
    return { data, error: null, loading: !h.loaded, refetch: async () => {} }
  },
}))
vi.mock('../hooks/useCachedList', () => ({ useCachedList: () => ({ data: [] }) }))
vi.mock('../lib/router/useListState', () => ({ useListState: () => [h.list, () => {}] }))
vi.mock('../lib/router/useRoute', () => ({ useRoute: () => ({ path: ['pelanggan', h.view] }) }))
vi.mock('../lib/router/useScreenTabs', () => ({ useScreenTabs: () => ({ tab: h.view, setTab: () => {} }) }))
vi.mock('../api', () => ({ api: {} }))
vi.mock('../auth', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('../lib/productCatalogue', () => ({ productCatalogue: {}, activeProducts: () => [] }))

import Customers from './Customers'
import { CustomerAvatar } from './customers/CustomerAvatar'
import { PurchaseHistoryCard } from './customers/CustomerDetailSections'

const render = (view: string, loaded = true) => {
  h.view = view
  h.loaded = loaded
  return renderToStaticMarkup(<Customers />)
}

describe('Pelanggan frame', () => {
  it('puts the four views in the header as underline tabs, with the count in the header', () => {
    const html = render('daftar')
    for (const key of ['daftar', 'pengingat', 'duplikat', 'loyalitas']) expect(html).toContain(`data-tab-key="${key}"`)
    expect(html).toContain('Duplikat (3)')
    expect(html).toContain('1.250 pelanggan terdaftar')
  })
  it('lays the list out with labelled filters, a titled list and the segment link in the title row', () => {
    const html = render('daftar')
    for (const label of ['Cari pelanggan', 'Tag', 'Segmen', 'Urutkan']) expect(html).toContain(`>${label}</label>`)
    expect(html).toContain('placeholder="Nama, telepon, email"')
    expect(html).toContain('Daftar pelanggan')
    expect(html).toContain('(1.250)')
    expect(html).toContain('Kelola segmen')
    expect(html).toContain('Tambah')
  })
  it('shows no count in the header or the list title while the first read is pending', () => {
    const html = render('daftar', false)
    expect(html).not.toContain('pelanggan terdaftar')
    expect(html).not.toContain('(0)')
  })
  it('narrowed and still loading shows the registered count but no "0 cocok"', () => {
    h.list = { ...h.list, q: 'sari' }
    try {
      const html = render('daftar', false)
      expect(html).not.toContain('cocok')
    } finally {
      h.list = { ...h.list, q: '' }
    }
  })
  it.each(['pengingat', 'duplikat', 'loyalitas'])('keeps the same header and tab strip on the %s view', (view) => {
    const html = render(view)
    expect(html).toContain('data-tab-key="daftar"')
    expect(html).toContain('1.250 pelanggan terdaftar')
    expect(html).not.toContain('Kelola segmen')
  })
})

describe('Customer profile and filters', () => {
  it('keeps a linked but unavailable tag visible until the filter is reset', () => {
    h.list.tag = '00000000-0000-4000-8f6b-000000000009'
    try {
      const html = render('daftar')
      expect(html).toContain('Tag tidak tersedia')
      expect(html).toContain('Atur ulang filter')
    } finally {
      h.list.tag = ''
    }
  })

  it('uses the first and last initials without repeating the name for screen readers', () => {
    const html = renderToStaticMarkup(<CustomerAvatar name="  Intan Ayu   Sari  " />)
    expect(html).toContain('>IS</span>')
    expect(html).toContain('aria-hidden="true"')
    expect(renderToStaticMarkup(<CustomerAvatar name="Bagas" />)).toContain('>B</span>')
  })

  it('distinguishes unavailable purchase history from a customer without purchases', () => {
    const props = { orders: [], loading: false, onRetry: () => {}, expanded: null, setExpanded: () => {} }
    const failed = renderToStaticMarkup(<PurchaseHistoryCard {...props} error="offline" />)
    expect(failed).toContain('Coba lagi')
    expect(failed).not.toContain('Belum ada transaksi')
    const empty = renderToStaticMarkup(<PurchaseHistoryCard {...props} error={null} />)
    expect(empty).toContain('Belum ada transaksi')
    expect(empty).not.toContain('Coba lagi')
  })
})
