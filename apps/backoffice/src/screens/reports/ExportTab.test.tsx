import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Outlet } from '@mandalika/api'

const report = vi.hoisted(() => ({
  summary: { data: {} as Record<string, unknown> | undefined, error: null as string | null, loading: false },
  list: { total: 0, loading: false },
}))
vi.mock('./useOrderReport', () => ({
  useOrderReport: () => ({
    summary: report.summary,
    list: { data: { data: [], meta: { total: report.list.total, page: 1, limit: 50 } }, error: null, loading: report.list.loading },
  }),
}))

import { ExportTab } from './ExportTab'

const render = () =>
  renderToStaticMarkup(<ExportTab filters={{} as never} outletId={null} activeOutletId={null} outlets={[] as Outlet[]} />)
const setSummary = (data: Record<string, unknown> | undefined, extra: { error?: string | null; loading?: boolean } = {}) => {
  report.summary = { data, error: extra.error ?? null, loading: extra.loading ?? false }
}
const isOff = (b: string | undefined) => /\sdisabled(=|\s|>)/.test(b ?? '')
const button = (html: string, name: string) => (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []).find((b) => b.includes(name))

describe('ExportTab summary', () => {
  it('uses sentence-case tiles with their sub lines, and states the two CSV scopes', () => {
    setSummary({ grossSales: 900000, grossOrders: 3, totalRefunds: 100000, refundedOrders: 1, netSales: 800000, totalOrders: 3, grossByPaymentMethod: { cash: 900000 }, refundsByPaymentMethod: { cash: 100000 } })
    const html = render()
    for (const t of ['Penjualan kotor', 'Refund pada hari refund', 'Penjualan bersih', 'Jumlah transaksi', '3 penjualan', '1 struk dengan refund']) expect(html).toContain(t)
    expect(html).toContain('CSV transaksi mengikuti semua filter dan mencakup seluruh halaman.')
    expect(html).toContain('CSV refund hanya mengikuti outlet dan tanggal refund.')
  })
  it('shows Rincian pembayaran with its columns after both CSV buttons', () => {
    setSummary({ grossSales: 900000, netSales: 800000, totalOrders: 3, grossByPaymentMethod: { cash: 900000 }, refundsByPaymentMethod: { cash: 100000 } })
    report.list.total = 3
    const html = render()
    expect(html).toContain('Rincian pembayaran')
    for (const h of ['Metode', 'Kotor', 'Refund', 'Bersih', 'Porsi']) expect(html).toContain(`>${h}</th>`)
    expect(html.indexOf('Rincian pembayaran')).toBeGreaterThan(html.indexOf('Unduh CSV refund'))
    expect(html).toContain('Pratinjau transaksi')
    expect(html).not.toContain('Breakdown Pembayaran')
    expect(isOff(button(html, 'Unduh CSV refund'))).toBe(false)
    expect(isOff(button(html, 'Unduh CSV transaksi<'))).toBe(false)
  })
  it('keeps the card with an empty text when there are no payments, and says why the order CSV is disabled', () => {
    setSummary({ grossSales: 0, netSales: 0, totalOrders: 0 })
    report.list.total = 0
    const html = render()
    expect(html).toContain('Belum ada pembayaran pada rentang ini')
    expect(html).toContain('CSV transaksi · Tidak ada transaksi pada rentang ini.')
    expect(button(html, 'Unduh CSV transaksi<')).toContain('aria-describedby="export-sale-hint"')
    expect(isOff(button(html, 'Unduh CSV refund'))).toBe(false)
  })
})

describe('ExportTab without a summary', () => {
  it('does not invent a zero count when the summary has no transaction count', () => {
    setSummary({})
    expect(render()).toMatch(/Jumlah transaksi<\/dt><dd[^>]*>–<\/dd>/)
  })
  it('keeps both CSV buttons and the table title while the summary loads; the order CSV stays enabled', () => {
    setSummary(undefined, { loading: true })
    report.list.total = 5
    const html = render()
    expect(html).toContain('Rincian pembayaran')
    expect(isOff(button(html, 'Unduh CSV refund'))).toBe(true)
    expect(isOff(button(html, 'Unduh CSV transaksi<'))).toBe(false)
    expect(html).toContain('CSV refund · Data masih dimuat.')
    expect(html).not.toContain('Belum ada pembayaran pada rentang ini')
    expect(html).not.toContain('Penjualan kotor')
  })
  it('keeps both CSV buttons enabled and shows an error when the summary request failed', () => {
    setSummary(undefined, { error: 'timeout' })
    report.list.total = 5
    const html = render()
    expect(html).toContain('Rincian pembayaran gagal dimuat.')
    expect(isOff(button(html, 'Unduh CSV refund'))).toBe(false)
    expect(isOff(button(html, 'Unduh CSV transaksi<'))).toBe(false)
    expect(html).not.toContain('Belum ada pembayaran pada rentang ini')
  })
  it('shows one combined reason when both buttons share it', () => {
    setSummary(undefined, { loading: true })
    report.list.loading = true
    const html = render()
    report.list.loading = false
    expect(html.match(/id="export-hint"/g)).toHaveLength(1)
    expect(html).toContain('<span id="export-hint">Data masih dimuat.</span>')
    expect(html).not.toContain('CSV refund · Data')
    expect(button(html, 'Unduh CSV refund')).toContain('aria-describedby="export-hint"')
    expect(button(html, 'Unduh CSV transaksi<')).toContain('aria-describedby="export-hint"')
  })
})
