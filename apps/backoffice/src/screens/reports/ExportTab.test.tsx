import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet } from '@mandalika/api'

const report = vi.hoisted(() => ({
  summary: {} as Record<string, unknown>,
}))
vi.mock('./useOrderReport', () => ({
  useOrderReport: () => ({
    summary: { data: report.summary, error: null, loading: false },
    list: { data: { data: [], meta: { total: 0, page: 1, limit: 50 } }, error: null, loading: false },
  }),
}))

import { ExportTab } from './ExportTab'

const render = () =>
  renderToStaticMarkup(<ExportTab filters={{} as never} outletId={null} activeOutletId={null} outlets={[] as Outlet[]} />)

describe('ExportTab summary', () => {
  it('uses sentence-case tiles with their sub lines, and the caveat strip with the refund CSV scope', () => {
    report.summary = { grossSales: 900000, grossOrders: 3, totalRefunds: 100000, refundedOrders: 1, netSales: 800000, totalOrders: 3, grossByPaymentMethod: { cash: 900000 }, refundsByPaymentMethod: { cash: 100000 } }
    const html = render()
    for (const t of ['Penjualan kotor', 'Refund pada hari refund', 'Penjualan bersih', 'Jumlah transaksi', '3 penjualan', '1 refund']) expect(html).toContain(t)
    expect(html).toContain('Refund dihitung pada hari refund, bukan hari penjualan. Daftar di bawah memakai hari penjualan. CSV refund memakai rentang tanggal dan outlet saja.')
  })
  it('shows Rincian pembayaran with its columns and both CSV buttons in the title', () => {
    report.summary = { grossSales: 900000, netSales: 800000, totalOrders: 3, grossByPaymentMethod: { cash: 900000 }, refundsByPaymentMethod: { cash: 100000 } }
    const html = render()
    expect(html).toContain('Rincian pembayaran')
    for (const h of ['Metode', 'Kotor', 'Refund', 'Bersih', 'Porsi']) expect(html).toContain(`>${h}</th>`)
    expect(html.indexOf('Rincian pembayaran')).toBeLessThan(html.indexOf('Unduh CSV refund'))
    expect(html).not.toContain('Breakdown Pembayaran')
  })
  it('keeps the card with an empty text when there are no payments, and says why the order CSV is disabled', () => {
    report.summary = { grossSales: 0, netSales: 0, totalOrders: 0 }
    const html = render()
    expect(html).toContain('Rincian pembayaran')
    expect(html).toContain('Belum ada pembayaran pada rentang ini')
    expect(html).toContain('Tidak ada transaksi pada rentang ini.')
    expect(html).toContain('aria-describedby="export-sale-hint"')
  })
})
