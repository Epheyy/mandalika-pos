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
    const out = renderToStaticMarkup(<RefundReportTab {...props} today="2026-12-10" />)
    for (const l of ['Jumlah refund', 'Total refund', 'Ada peringatan']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Daftar refund</h2>')
    expect(out.indexOf('Unduh CSV refund')).toBeGreaterThan(out.indexOf('>Daftar refund</h2>'))
    expect(searchBar(out)).not.toContain('Unduh CSV')
    expect(out).not.toContain('Rp 0')
  })

  it('shows the calculated comparison when an accepted tablet claim differs from the system', () => {
    polled.loading = false
    polled.data = {
      data: [{
        id: 'r1', orderNumber: 'REF-1', seq: 1, scope: 'partial', refundedAt: '2026-12-01T12:00:00Z',
        outletName: 'Pakuwon', paymentMethod: 'cash', amount: 125000, claimedAmount: 125000, computedAmount: 100000,
        amountWarning: 'amount_mismatch', reason: 'Salah varian', items: [],
      }],
      summary: { count: 1, totalAmount: 125000, flaggedCount: 1 },
      meta: { page: 1, limit: 50, total: 1 },
    }
    const out = renderToStaticMarkup(<RefundReportTab {...props} today="2026-12-10" />)
    expect(out).toMatch(/Sistem Rp.100\.000/)
    expect(out).not.toContain('Klaim Rp')
    expect(out).toMatch(/Rp.125\.000/)
  })

  it('keeps the fields and suppresses results for reversed dates', () => {
    const out = renderToStaticMarkup(<RefundReportTab {...props} dateFrom="2026-12-12" today="2026-12-10" />)
    expect(out).toContain('Filter refund')
    expect(out).toContain('range-error')
    expect(out).not.toContain('Daftar refund')
  })
})

describe('VoidReportTab', () => {
  it('keeps the range controls but hides stale numbers and export when the dates are reversed', () => {
    const out = renderToStaticMarkup(<VoidReportTab {...props} dateFrom="2026-12-12" today="2026-12-10" />)
    expect(out).toContain('Filter pembatalan')
    expect(out).toContain('range-error')
    expect(out).not.toContain('Ringkasan pembatalan')
    expect(out).not.toContain('Unduh CSV')
  })

  it('distinguishes a cancelled replacement and uses server totals excluding historical imports', () => {
    polled.loading = false
    const sale = { orderId: '1', orderNumber: 'TR-1', kind: 'void', state: 'replaced', originalTotal: 100000,
      businessDate: '2026-12-05', replacementOrderNumber: 'TR-2', replacementTotal: 100000, replacementStanding: false }
    polled.data = {
      data: [sale, { orderId: 'old', orderNumber: 'TR-0', kind: 'legacy_import', state: 'legacy',
        originalTotal: 45000, businessDate: '2026-12-05' }],
      meta: { total: 2, page: 1, limit: 50 }, byReason: [],
      totals: { voids: 1, originalTotal: 100000, replacementTotal: 0, correctionTotal: 0 },
    }
    const out = renderToStaticMarkup(<VoidReportTab {...props} today="2026-12-10" />)
    expect(out).toContain('Pengganti dibatalkan')
    expect(out).toContain('1 transaksi impor lama')
    expect(out).toContain('TR-0')
    expect(out).toMatch(/Pengganti berlaku<\/dt><dd[^>]*>Rp 0</)
  })

  it('shows totals, a breakdown per reason and keeps the checkbox in the filter bar', () => {
    polled.loading = false
    polled.data = {
      data: [], meta: { total: 0, page: 1, limit: 25 },
      totals: { voids: 2, originalTotal: 300000, replacementTotal: 200000, correctionTotal: -100000 },
      byReason: [{ reasonCode: 'wrong_item', voids: 2, originalTotal: 300000 }],
    }
    const out = renderToStaticMarkup(<VoidReportTab {...props} today="2026-12-10" />)
    for (const l of ['Pembatalan', 'Total asli', 'Pengganti berlaku', 'Penyesuaian koreksi']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Per alasan</h2>')
    expect(out).toContain('aria-labelledby="void-per-reason"')
    expect(out).toMatch(/<dd class="[^"]*text-danger[^"]*">-Rp 100\.000<\/dd>/)
    expect(out).toContain('Rp 300.000')
    expect(out.indexOf('role="search"')).toBeLessThan(out.indexOf('Setelah shift ditutup'))
    expect(out.indexOf('Setelah shift ditutup')).toBeLessThan(out.indexOf('>Total asli</dt>'))
    expect(out).toContain('>Daftar pembatalan</h2>')
    expect(out.indexOf('Unduh CSV pembatalan')).toBeGreaterThan(out.indexOf('>Daftar pembatalan</h2>'))
    expect(searchBar(out)).not.toContain('Unduh CSV')
  })
})

describe('DiscountCodeReportTab', () => {
  const codeProps = { ...props, today: '2026-12-10', scope: 'Semua outlet', canManageCodes: false }
  it('keeps the filter controls and hides results when dates are reversed', () => {
    const out = renderToStaticMarkup(<DiscountCodeReportTab {...codeProps} dateFrom="2026-12-11" />)
    expect(out).toContain('Filter kode diskon')
    expect(out).toContain('range-error')
    expect(out).not.toContain('Ringkasan seluruh kode')
  })

  it('does not present missing numbers as zero during loading', () => {
    polled.data = undefined
    polled.loading = true
    const out = renderToStaticMarkup(<DiscountCodeReportTab {...codeProps} />)
    expect(out).not.toContain('Rp 0')
    expect(out).not.toContain('Belum ada penukaran')
    polled.loading = false
  })

  it('shows the three tiles and titles the list', () => {
    polled.data = { data: [], meta: { total: 0, page: 1, limit: 50 }, summary: { totalRedemptions: 4, totalValue: 50000, distinctCodes: 2 } }
    const out = renderToStaticMarkup(<DiscountCodeReportTab {...codeProps} />)
    for (const l of ['Transaksi dengan kode', 'Total nilai diskon', 'Kode terpakai']) expect(out).toContain(`>${l}</dt>`)
    expect(out).toContain('>Penukaran kode diskon (0)</h2>')
    expect(out).toContain('Rp 50.000')
  })
})
