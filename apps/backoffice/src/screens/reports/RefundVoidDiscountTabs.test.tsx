import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const polled = vi.hoisted(() => ({ data: undefined as unknown, loading: false }))
vi.mock('../../hooks/usePolledQuery', () => ({
  // The voider list query is the only one with a 300000 ms interval; it gets an empty list.
  usePolledQuery: (_fn: unknown, _deps: unknown, interval?: number) => ({
    data: interval === 300000 ? [] : polled.data, error: null, loading: polled.loading, refetch: async () => {},
  }),
}))
vi.mock('../../auth', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('../../lib/router/useListState', () => ({
  useListState: (schema: Record<string, { default: unknown }>) => [
    Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, v.default])), () => {},
  ],
}))

import { RefundReportTab } from './RefundReportTab'
import { VoidReportTab } from './VoidReportTab'
import { DiscountCodeReportTab } from './DiscountCodeReportTab'

/** The filter bar's markup: from role="search" up to the first tile list. */
const searchBar = (out: string) => out.slice(out.indexOf('role="search"'), out.indexOf('<dl'))

const props = { dateFrom: '2026-12-01', dateTo: '2026-12-10', outletId: '' }

describe('RefundReportTab', () => {
  it('shows the three tiles and the CSV button in the list title while loading', () => {
    polled.data = undefined
    polled.loading = true
    const out = renderToStaticMarkup(<RefundReportTab {...props} />)
    for (const l of ['Jumlah refund', 'Total refund', 'Ada peringatan']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Daftar refund</h3>')
    expect(out.indexOf('Unduh CSV refund')).toBeGreaterThan(out.indexOf('>Daftar refund</h3>'))
    expect(searchBar(out)).not.toContain('Unduh CSV')
  })
})

describe('VoidReportTab', () => {
  it('shows totals, per-reason tiles and keeps the checkbox in the filter bar', () => {
    polled.loading = false
    polled.data = {
      data: [], meta: { total: 0, page: 1, limit: 25 },
      totals: { voids: 2, originalTotal: 300000, replacementTotal: 200000, correctionTotal: -100000 },
      byReason: [{ reasonCode: 'wrong_item', voids: 2, originalTotal: 300000 }],
    }
    const out = renderToStaticMarkup(<VoidReportTab {...props} />)
    for (const l of ['Pembatalan', 'Total asli', 'Pengganti berlaku', 'Penyesuaian koreksi']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Per alasan</h3>')
    expect(out).toContain('aria-labelledby="void-per-reason"')
    expect(out).toMatch(/<dd class="[^"]*text-danger[^"]*">-Rp 100\.000<\/dd>/)
    expect(out).toContain('Rp 300.000')
    expect(out.indexOf('role="search"')).toBeLessThan(out.indexOf('Setelah shift ditutup'))
    expect(out.indexOf('Setelah shift ditutup')).toBeLessThan(out.indexOf('>Total asli</dt>'))
    expect(out).toContain('>Daftar pembatalan</h3>')
    expect(out.indexOf('Unduh CSV pembatalan')).toBeGreaterThan(out.indexOf('>Daftar pembatalan</h3>'))
    expect(searchBar(out)).not.toContain('Unduh CSV')
  })
})

describe('DiscountCodeReportTab', () => {
  it('shows the three tiles and titles the list', () => {
    polled.data = { data: [], meta: { total: 0, page: 1, limit: 50 }, summary: { totalRedemptions: 4, totalValue: 50000, distinctCodes: 2 } }
    const out = renderToStaticMarkup(<DiscountCodeReportTab {...props} />)
    for (const l of ['Total penukaran', 'Total nilai diskon', 'Jumlah kode']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Penukaran kode diskon</h3>')
    expect(out).toContain('Rp 50.000')
  })
})
