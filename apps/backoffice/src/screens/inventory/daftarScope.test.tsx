import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { identityColumns } from './daftarScope'

const row = { outletName: 'Mandalika Grand Indonesia', productName: 'Signature Amber Oud', variantSize: '50 ml', sku: 'MDL-EDP-AMBR-50', stock: 4 }

describe('identityColumns', () => {
  it('has no SKU column; the SKU is a muted monospace sub-line under the product name', () => {
    const cols = identityColumns<typeof row>()
    expect(cols.map((c) => c.header)).toEqual(['Outlet', 'Produk', 'Ukuran', 'Stok'])
    const html = renderToStaticMarkup(<>{cols[1].cell(row)}</>)
    expect(html).toContain('font-bold')
    expect(html).toContain('Signature Amber Oud')
    expect(html).toMatch(/font-mono[^>]*text-gray-500[^>]*>MDL-EDP-AMBR-50</)
  })

  it('shows a dash for an empty SKU', () => {
    const html = renderToStaticMarkup(<>{identityColumns<typeof row>()[1].cell({ ...row, sku: '' })}</>)
    expect(html).toContain('>—<')
  })
})
