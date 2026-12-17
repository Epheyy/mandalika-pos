import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Product } from '@mandalika/api'
import { promoUsageFromTally } from './metrics'
import { PromoCard, StockCard } from './RingkasanCards'

const product = (name: string, stock: number): Product =>
  ({ id: name, name, isActive: true, variants: [{ id: name + '-v', size: '', price: 1000, stock }] }) as unknown as Product

const tally = new Map([['Diskon Akhir Tahun', { count: 4, amount: 120000 }], ['Potongan manual', { count: 1, amount: 5000 }]])

describe('Stok produk card', () => {
  it('shows the card to a person without the inventory permission, with no link', () => {
    const html = renderToStaticMarkup(<StockCard canOpenInventory={false} products={[product('Aroma A', 0), product('Aroma B', 3)]} loading={false} error={false} />)
    expect(html).toContain('Stok produk')
    expect(html).toContain('1 habis · 1 menipis')
    expect(html).toContain('Aroma A')
    expect(html).not.toContain('href=')
  })
  it('links to Inventori only when the person may open it', () => {
    const html = renderToStaticMarkup(<StockCard canOpenInventory products={[product('Aroma A', 0)]} loading={false} error={false} />)
    expect(html).toContain('href="#/inventori/stok"')
  })
})

describe('Promosi card', () => {
  it('shows usage and value without a link when the person cannot manage promotions', () => {
    const html = renderToStaticMarkup(<PromoCard canOpenPromotions={false} promo={promoUsageFromTally(tally, [{ name: 'Diskon Akhir Tahun' } as never])} error={false} loading={false} />)
    expect(html).toContain('Promosi')
    expect(html).toContain('Penggunaan')
    expect(html).toContain('Nilai promosi')
    expect(html).toContain('Diskon Akhir Tahun')
    expect(html).not.toContain('href=')
  })
  it('links to Daftar promosi only when the person may open it', () => {
    const html = renderToStaticMarkup(<PromoCard canOpenPromotions promo={promoUsageFromTally(tally, [])} error={false} loading={false} />)
    expect(html).toContain('href="#/promosi/daftar"')
  })
  it('only says the list is out of date, not that the numbers cover every discount, when a refresh failed but the list is there', () => {
    const html = renderToStaticMarkup(<PromoCard canOpenPromotions promo={promoUsageFromTally(tally, [])} error={false} loading={false} refreshFailed />)
    expect(html).toContain('Daftar nama promosi belum dapat diperbarui.')
    expect(html).not.toContain('mencakup semua diskon')
  })
  it('shows "Memuat promosi…" and no totals while the promotion list is still loading, never numbers from an unknown list', () => {
    const html = renderToStaticMarkup(<PromoCard canOpenPromotions promo={promoUsageFromTally(tally, [])} error={false} loading />)
    expect(html).toContain('Memuat promosi…')
    expect(html).not.toContain('Penggunaan')
    expect(html).not.toContain('Nilai promosi')
  })
  it('still shows usage and value, with the warning, when the promotion list failed to load', () => {
    const html = renderToStaticMarkup(<PromoCard canOpenPromotions promo={promoUsageFromTally(tally, null)} error loading={false} />)
    expect(html).toContain('Daftar promosi gagal dimuat. Angka di bawah mencakup semua diskon, termasuk manual dan kode.')
    expect(html).toContain('Penggunaan')
    expect(html).toMatch(/>5</) // 4 + 1 uses, counted from the orders
    expect(html).toContain('Nilai promosi')
    expect(html).toContain('125.000')
  })
})

describe('promoUsageFromTally without a promotion list', () => {
  it('counts every tallied label and lists them most used first', () => {
    const u = promoUsageFromTally(tally, null)
    expect(u.totalCount).toBe(5)
    expect(u.totalAmount).toBe(125000)
    expect(u.rows.map((r) => r.name)).toEqual(['Diskon Akhir Tahun', 'Potongan manual'])
  })
  it('keeps the joined behaviour with a list: unused promotions at 0, unknown labels left out', () => {
    const u = promoUsageFromTally(tally, [{ name: 'Diskon Akhir Tahun' }, { name: 'Tidak dipakai' }] as never)
    expect(u.rows.map((r) => [r.name, r.count])).toEqual([['Diskon Akhir Tahun', 4], ['Tidak dipakai', 0]])
    expect(u.totalCount).toBe(4)
  })
})
