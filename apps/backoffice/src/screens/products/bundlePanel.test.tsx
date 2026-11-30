import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BundleSettings } from '@mandalika/api'
import { BundlePriceTable } from './BundlePriceTable'
import { OutletGroupsList } from './OutletGroupsCard'
import { PriceGroupsCard } from './PriceGroupsCard'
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

  it('shows no "Isi harga" hint to a read-only user', () => {
    expect(table(false)).toContain('Isi harga')
    expect(table(true)).not.toContain('Isi harga')
  })

  it('greys a disabled price box like the mock', () => {
    expect(inputLabelled(html, 'Premium Extrait 100ml')).toContain('disabled:bg-paper-1')
  })
})

describe('PriceGroupsCard header', () => {
  it('keeps the add button on one line', () => {
    const groups = settingsToGroupsForm(settings).groups
    const html = renderToStaticMarkup(
      <PriceGroupsCard groups={groups} outletCounts={outletCounts} readOnly={false} onAdd={noop} onRename={noop} onDelete={noop} />,
    )
    expect(html).toMatch(/class="[^"]*whitespace-nowrap[^"]*"[^>]*>\+ Tambah kelompok/)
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

describe('PriceGroupsCard', () => {
  const groups = settingsToGroupsForm(settings).groups
  const card = (readOnly: boolean) =>
    renderToStaticMarkup(
      <PriceGroupsCard groups={groups} outletCounts={outletCounts} readOnly={readOnly} onAdd={noop} onRename={noop} onDelete={noop} />,
    )

  it('shows the admin actions, with Hapus disabled and explained', () => {
    const html = card(false)
    expect(html).toContain('+ Tambah kelompok')
    expect(html).toContain('Ubah nama')
    expect(html).toContain('Default')
    expect(html).toContain('title="Kelompok default tidak bisa dihapus"')
    expect(html).toContain('title="Pindahkan 12 outlet dulu"')
    expect(html).toContain('Pindahkan 12 outlet dulu</p>')
  })

  it('hides every action for a non-admin', () => {
    const html = card(true)
    expect(html).toContain('Standar')
    expect(html).toContain('12 outlet')
    for (const text of ['Tambah kelompok', 'Ubah nama', 'Hapus']) expect(html).not.toContain(text)
  })
})

describe('OutletGroupsList', () => {
  const form = settingsToGroupsForm(settings)
  const outlets = [
    { outletId: 'o1', name: 'Mandalika BSD', code: 'BSD', isActive: true, groupId: STD },
    { outletId: 'o2', name: 'Mandalika Lama', code: 'LAMA', isActive: false, groupId: STD },
  ]
  const list = (readOnly: boolean) =>
    renderToStaticMarkup(
      <OutletGroupsList
        outlets={outlets}
        groups={form.groups}
        outletGroups={{ o1: PRE, o2: STD }}
        savedOutletGroups={{ o1: STD, o2: STD }}
        outletCounts={{ [STD]: 1, [PRE]: 1 }}
        readOnly={readOnly}
        onMove={noop}
      />,
    )

  it('shows filters with counts, the inactive badge and marks only the moved row', () => {
    const html = list(false)
    expect(html).toContain('Semua 2')
    expect(html).toContain('Premium 1')
    expect(html).toContain('Nonaktif')
    expect(html.match(/data-changed="true"/g)?.length).toBe(1)
  })

  it('disables the selects when read-only', () => {
    const selects = list(true).match(/<select[^>]*>/g) ?? []
    expect(selects).toHaveLength(2)
    for (const t of selects) expect(isDisabled(t)).toBe(true)
    expect((list(false).match(/<select[^>]*>/g) ?? []).some(isDisabled)).toBe(false)
  })
})
