import { describe, it, expect } from 'vitest'
import type { BundleCatalog } from '@mandalika/api'
import { aromaRows, bundleSizeList } from './bundleSettings'

const EXT = 'EXTRAIT DE PARFUM'
const PI = 'PARFUM INTENSE'
const lines = [
  { line: EXT, label: 'Extrait', short: 'EXT' },
  { line: PI, label: 'Parfum Intense', short: 'PI' },
]

const offer = (line: string, short: string, size: string, price: number) => ({
  line, lineLabel: short, lineShort: short, size, price,
  largeVariantSize: size, atomizerVariantSize: '10ml', vialVariantSize: '2ml',
})

const catalog: BundleCatalog = {
  lines,
  pieces: [],
  products: [
    { productId: 'c', productName: 'CHAMPION', offers: [offer(EXT, 'EXT', '120ml', 850000), offer(PI, 'PI', '120ml', 795000)], missing: [] },
    {
      productId: 'b', productName: 'ONLY THE BRAVE',
      offers: [offer(EXT, 'EXT', '120ml', 850000)],
      missing: [{ line: PI, size: '120ml', reason: 'no_vial', text: '2ml Parfum Intense belum ada' }],
    },
    {
      productId: 'n', productName: 'NO1', offers: [],
      missing: [
        { line: EXT, size: '120ml', reason: 'no_atomizer', text: 'atomizer belum ada' },
        { line: PI, size: '120ml', reason: 'no_atomizer', text: 'atomizer belum ada' },
      ],
    },
  ],
}

describe('aromaRows', () => {
  it('lists every product with chips and notes', () => {
    const rows = aromaRows(catalog, 'all')
    expect(rows.map((r) => r.name)).toEqual(['CHAMPION', 'ONLY THE BRAVE', 'NO1'])
    expect(rows[0].offers.map((o) => o.text)).toEqual(['EXT 120ml · Rp 850.000', 'PI 120ml · Rp 795.000'])
    expect(rows[1].notes.map((n) => n.text)).toEqual(['PI: 2ml Parfum Intense belum ada'])
    expect(rows[2].offers).toEqual([])
    expect(rows[2].notes.map((n) => n.text)).toEqual(['atomizer belum ada'])
  })

  it('filter "missing" keeps only NO1 and ONLY THE BRAVE', () => {
    expect(aromaRows(catalog, 'missing').map((r) => r.name)).toEqual(['ONLY THE BRAVE', 'NO1'])
  })
})

describe('bundleSizeList', () => {
  it('works on settings without groups, outlets or a revision (older backend)', () => {
    const old = { standard: [{ size: '90ml', price: 1 }, { size: '120ml', price: 2 }], lines: [], linePrices: [] }
    expect(bundleSizeList(old)).toEqual(['90ml', '100ml', '110ml', '120ml'])
  })

  it('is the three default sizes when nothing is priced', () => {
    expect(bundleSizeList({ standard: [] })).toEqual(['100ml', '110ml', '120ml'])
  })
})
