import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BundleSettings } from '@mandalika/api'
import { BundlePriceTable } from './BundlePriceTable'
import { settingsToGroupsForm } from './bundleGroupsForm'
import { BUNDLE_ADMIN_NOTE } from './bundleSettings'
import { canEditBundles } from '../../lib/navAccess'

const EXT = 'EXTRAIT DE PARFUM'
const PI = 'PARFUM INTENSE'
const STD = '5ad7a12d-0000-4000-8000-000000000001'
const PRE = '5ad7a12d-0000-4000-8000-000000000002'

const settings: BundleSettings = {
  revision: 7,
  standard: [
    { size: '100ml', price: 1050000 },
    { size: '110ml', price: 1150000 },
    { size: '120ml', price: 1200000 },
  ],
  linePrices: [{ line: EXT, size: '120ml', price: 1500000 }],
  lines: [
    { line: EXT, label: 'Extrait', short: 'EXT' },
    { line: PI, label: 'Parfum Intense', short: 'PI' },
  ],
  groups: [
    { id: STD, name: 'Standar', isDefault: true, outletCount: 15, standard: [], linePrices: [] },
    {
      id: PRE,
      name: 'Premium',
      isDefault: false,
      outletCount: 12,
      standard: [
        { size: '110ml', price: 1250000 },
        { size: '120ml', price: 1400000 },
      ],
      linePrices: [{ line: PI, size: '120ml', price: 1450000 }],
    },
  ],
  outlets: [],
}

const lineLabels = { [EXT]: 'Extrait', [PI]: 'Parfum Intense' }
const outletCounts = { [STD]: 15, [PRE]: 12 }
const noop = () => {}

function table(readOnly: boolean) {
  return renderToStaticMarkup(
    <BundlePriceTable form={settingsToGroupsForm(settings)} lineLabels={lineLabels} outletCounts={outletCounts} onChange={noop} readOnly={readOnly} />,
  )
}

const inputs = (html: string) => html.match(/<input[^>]*>/g) ?? []
const isDisabled = (tag: string) => /\sdisabled(=|\s|>|\/)/.test(tag)
const inputLabelled = (html: string, label: string) => inputs(html).find((t) => t.includes(`aria-label="${label}"`)) ?? ''

describe('BundlePriceTable', () => {
  const html = table(false)

  it('shows one column per group with its outlet count', () => {
    expect(html).toContain('Standar')
    expect(html).toContain('15 outlet')
    expect(html).toContain('Premium')
    expect(html).toContain('12 outlet')
  })

  it('has the standard section and one section per line', () => {
    expect(html).toContain('Harga standar (semua lini)')
    expect(html).toContain('Extrait (lini ERP)')
    expect(html).toContain('Parfum Intense (lini ERP)')
    expect(html).toContain('Parfum Intense 120ml')
  })

  it('disables a cell that needs its default price first, with hint and placeholder', () => {
    const cell = inputLabelled(html, 'Premium Extrait 100ml')
    expect(isDisabled(cell)).toBe(true)
    expect(cell).toContain('placeholder="= Rp 1.050.000 (Standar)"')
    expect(html).toContain('Isi harga Premium 100ml dulu')
    expect(isDisabled(inputLabelled(html, 'Premium Extrait 110ml'))).toBe(false)
    expect(isDisabled(inputLabelled(html, 'Standar 100ml'))).toBe(false)
  })

  it('disables every input when read-only', () => {
    const all = inputs(table(true))
    expect(all.length).toBeGreaterThan(0)
    for (const t of all) expect(isDisabled(t)).toBe(true)
  })
})

describe('canEditBundles', () => {
  it('is true only for the admin', () => {
    expect(canEditBundles({ role: 'admin' })).toBe(true)
    expect(canEditBundles({ role: 'manager', allOutlets: true })).toBe(false)
    expect(canEditBundles({ role: 'cashier' })).toBe(false)
    expect(canEditBundles(null)).toBe(false)
  })

  it('has the admin note copy', () => {
    expect(BUNDLE_ADMIN_NOTE).toBe('Hanya admin yang bisa mengubah harga bundle.')
  })
})
