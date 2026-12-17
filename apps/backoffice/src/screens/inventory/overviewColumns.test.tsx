import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { InventoryOverviewLocation, InventoryOverviewRow } from '@mandalika/api'
import { hasBelowPar, matrixColumns } from './overviewColumns'

const loc = (id: string, name: string): InventoryOverviewLocation => ({ id, name, kind: 'outlet' }) as InventoryOverviewLocation
const LOCATIONS = [loc('a', 'BSD'), loc('b', 'Botani')]
const row = {
  productId: 'p1', productName: '24hours', variantSize: '120 ml', sku: 'PP120E-24H', total: 12,
  cells: [{ locationId: 'a', stock: 3, belowPar: true }, { locationId: 'b', stock: 9, belowPar: false }],
} as unknown as InventoryOverviewRow

const render = (node: unknown) => renderToStaticMarkup(<>{node}</>)

describe('Ikhtisar matrix columns', () => {
  const cols = matrixColumns(LOCATIONS, LOCATIONS.length)

  it('leads with the sticky Varian / SKU column and ends with a right-aligned Total', () => {
    expect(cols[0]).toMatchObject({ header: 'Varian / SKU', sticky: true })
    expect(cols[cols.length - 1]).toMatchObject({ header: 'Total', align: 'right' })
    expect(cols.slice(1).every((c) => c.align === 'right')).toBe(true)
  })

  it('shows the variant in bold and the SKU on its own line', () => {
    const html = render(cols[0]!.cell(row))
    expect(html).toContain('<span class="font-bold text-ink-900">24hours 120 ml</span>')
    expect(html).toContain('class="inventory-sku">PP120E-24H')
    expect(html).not.toContain('font-mono')
  })

  it('says below PAR in text as well as in red', () => {
    expect(render(cols[1]!.cell(row))).toContain('Di bawah PAR')
    expect(render(cols[2]!.cell(row))).not.toContain('Di bawah PAR')
  })

  it('keeps the all-locations sub-label when a kind filter hides columns', () => {
    const filtered = matrixColumns([LOCATIONS[0]!], 2)
    expect(render(filtered[filtered.length - 1]!.cell(row))).toContain('Semua lokasi: 12')
    expect(render(cols[cols.length - 1]!.cell(row))).not.toContain('Semua lokasi')
  })

  it('counts below-PAR only in the shown locations', () => {
    expect(hasBelowPar(row, ['a', 'b'])).toBe(true)
    expect(hasBelowPar(row, ['b'])).toBe(false)
  })
})
