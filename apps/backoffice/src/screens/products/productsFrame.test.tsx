import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Product } from '@mandalika/api'
import { CatalogueLockedNote, CATALOGUE_LOCKED_NOTE } from './CatalogueLockedNote'
import { CategoriesTable } from './CategoriesTable'
import { ProductsFilters } from './ProductsFilters'
import { ProductsTable } from './ProductsTable'
import { LOW_STOCK_MAX, PRODUCTS_SCHEMA, type ProductsListState } from './productsListState'

const noop = () => {}
const state = Object.fromEntries(Object.entries(PRODUCTS_SCHEMA).map(([k, v]) => [k, v.default])) as unknown as ProductsListState
const product = {
  id: 'p1', name: 'Melati', brand: 'Mandalika', categoryId: 'c1', isActive: true,
  variants: [{ id: 'v1', size: '30 ml', price: 100000, stock: 5, sku: 'M-30' }],
} as unknown as Product

describe('Produk list filters', () => {
  const html = renderToStaticMarkup(<ProductsFilters state={state} categories={[{ id: 'c1', name: 'Floral' }]} activeCount={0} onChange={noop} onReset={noop} />)

  it('labels every filter above its field, with Status and Stok as separate selects', () => {
    for (const label of ['Cari produk', 'Kategori', 'Status', 'Stok', 'Urutkan']) expect(html).toContain(`>${label}</label>`)
    expect((html.match(/<select/g) ?? []).length).toBe(4)
    expect(html).not.toContain('aria-pressed')
  })

  it('keeps the URL codes as values and says what low stock means', () => {
    expect(html).toContain('value="aktif"')
    expect(html).toContain('value="nonaktif"')
    expect(html).toContain('value="low"')
    expect(html).toContain('value="out"')
    expect(html).toContain(`Stok rendah (${LOW_STOCK_MAX} atau kurang)`)
    expect(html).toContain('placeholder="Nama, brand, SKU, barcode"')
  })

  it('names the scope after the fields', () => {
    expect(html.indexOf('Cakupan:')).toBeGreaterThan(html.indexOf('Urutkan'))
  })
})

describe('ProductsTable frame', () => {
  const html = renderToStaticMarkup(<ProductsTable rows={[product]} catName={() => 'Parfum'} loading={false} titleCount={12} onEdit={noop} onDelete={noop} />)

  it('titles the list with its count', () => {
    expect(html).toContain('Daftar produk')
    expect(html).toContain('(12)')
  })

  it('puts Varian & Stok right after the product column', () => {
    const headers = ['>Produk<', '>Varian &amp; Stok<', '>Kategori<', '>Status<'].map((h) => html.indexOf(h))
    expect(headers.every((i) => i >= 0)).toBe(true)
    expect([...headers].sort((a, b) => a - b)).toEqual(headers)
  })
})

describe('CategoriesTable frame', () => {
  it('titles the list with its count once known', () => {
    const html = renderToStaticMarkup(<CategoriesTable categories={[{ id: 'c1', name: 'Floral' }]} counts={{}} titleCount={1} onEdit={noop} onDelete={noop} />)
    expect(html).toContain('Daftar kategori')
    expect(html).toContain('(1)')
  })
})

describe('CatalogueLockedNote', () => {
  it('renders as an info strip with the same text', () => {
    const html = renderToStaticMarkup(<CatalogueLockedNote />)
    expect(html).toContain('role="note"')
    expect(html).toContain(CATALOGUE_LOCKED_NOTE)
    expect(html).toContain('bg-info-bg')
  })
})
