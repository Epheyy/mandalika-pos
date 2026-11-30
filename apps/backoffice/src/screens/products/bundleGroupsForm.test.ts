import { describe, it, expect, vi } from 'vitest'
import { ApiError } from '@mandalika/api'
import type { BundleSettings } from '@mandalika/api'
import {
  cellState,
  afterSaveOk,
  changeItems,
  groupsFormProblems,
  groupsFormToInput,
  groupWriteError,
  groupWriteUpdaters,
  mergeAfterGroupWrite,
  mergeGroupsIntoForm,
  saveBundleGroups,
  settingsToGroupsForm,
  type BundleGroupsForm,
  type GroupPricesForm,
} from './bundleGroupsForm'

const EXT = 'EXTRAIT DE PARFUM'
const PI = 'PARFUM INTENSE'
const STD = '5ad7a12d-0000-4000-8000-000000000001'
const PRE = '5ad7a12d-0000-4000-8000-000000000002'
const MALL = '5ad7a12d-0000-4000-8000-000000000003'
const O1 = '00000000-0000-4000-8000-0000000000a1'
const O2 = '00000000-0000-4000-8000-0000000000a2'
const O3 = '00000000-0000-4000-8000-0000000000a3'
const STALE = 'Harga bundle sudah diubah orang lain. Muat ulang.'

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
    { id: STD, name: 'Standar', isDefault: true, outletCount: 2, standard: [], linePrices: [] },
    {
      id: PRE,
      name: 'Premium',
      isDefault: false,
      outletCount: 1,
      standard: [
        { size: '110ml', price: 1250000 },
        { size: '120ml', price: 1400000 },
      ],
      linePrices: [{ line: PI, size: '120ml', price: 1450000 }],
    },
  ],
  outlets: [
    { outletId: O1, name: 'BSD', code: 'BSD', isActive: true, groupId: STD },
    { outletId: O2, name: 'Mall', code: 'MKS', isActive: true, groupId: PRE },
    { outletId: O3, name: 'Lama', code: '', isActive: false, groupId: STD },
  ],
}

const mall = { id: MALL, name: 'Mall', isDefault: false, outletCount: 0, standard: [], linePrices: [] }

const load = () => settingsToGroupsForm(settings)

/** A copy of the form with one group's price block replaced. */
const withPrices = (f: BundleGroupsForm, id: string, patch: (p: GroupPricesForm) => GroupPricesForm): BundleGroupsForm => ({
  ...f,
  prices: { ...f.prices, [id]: patch(f.prices[id]) },
})
const setStandard = (f: BundleGroupsForm, id: string, size: string, text: string) =>
  withPrices(f, id, (p) => ({ ...p, standard: { ...p.standard, [size]: text } }))
const setLine = (f: BundleGroupsForm, id: string, line: string, size: string, text: string) =>
  withPrices(f, id, (p) => ({ ...p, lines: { ...p.lines, [line]: { ...p.lines[line], [size]: text } } }))

describe('settingsToGroupsForm / groupsFormToInput', () => {
  it('round-trips the loaded settings', () => {
    const f = load()
    expect(f.revision).toBe(7)
    expect(f.sizes).toEqual(['100ml', '110ml', '120ml'])
    expect(f.lines).toEqual([EXT, PI])
    expect(f.outletGroups).toEqual({ [O1]: STD, [O2]: PRE, [O3]: STD })
    expect(groupsFormToInput(f, f)).toEqual({
      standard: settings.standard,
      linePrices: settings.linePrices,
      revision: 7,
      groups: [{ groupId: PRE, standard: settings.groups[1].standard, linePrices: settings.groups[1].linePrices }],
      outletGroups: [],
    })
  })

  it('adds stored sizes and line names beyond the defaults', () => {
    const f = settingsToGroupsForm({
      ...settings,
      standard: [...settings.standard, { size: '90ml', price: 900000 }],
      linePrices: [...settings.linePrices, { line: 'ORPHAN', size: '90ml', price: 950000 }],
    })
    expect(f.sizes).toEqual(['90ml', '100ml', '110ml', '120ml'])
    expect(f.lines).toEqual([EXT, PI, 'ORPHAN'])
  })

  it('sends only the outlets whose group changed', () => {
    const saved = load()
    const f = { ...saved, outletGroups: { ...saved.outletGroups, [O1]: PRE } }
    expect(groupsFormToInput(f, saved).outletGroups).toEqual([{ outletId: O1, groupId: PRE }])
    expect(changeItems(f, saved)).toEqual(['Kelompok outlet'])
  })

  it('lists price and assignment changes in display order', () => {
    const saved = load()
    const f = { ...setStandard(saved, STD, '100ml', '1100000'), outletGroups: { ...saved.outletGroups, [O1]: PRE } }
    expect(changeItems(f, saved)).toEqual(['Harga bundle', 'Kelompok outlet'])
    expect(changeItems(saved, saved)).toEqual([])
  })
})

describe('cellState', () => {
  const f = load()
  const noStd100 = setStandard(f, STD, '100ml', '')

  it('default standard cell is always open', () => {
    expect(cellState(f, STD, '', '100ml')).toEqual({ placeholder: 'Rp 0', disabled: false })
  })
  it('default line cell shows the standard price', () => {
    expect(cellState(f, STD, EXT, '100ml')).toEqual({ placeholder: '= Rp 1.050.000', disabled: false })
  })
  it('default line cell has no placeholder when the standard is empty', () => {
    expect(cellState(noStd100, STD, EXT, '100ml')).toEqual({ placeholder: '', disabled: false })
  })
  it('group standard falls back to the default standard', () => {
    expect(cellState(f, PRE, '', '100ml')).toEqual({ placeholder: '= Rp 1.050.000 (Standar)', disabled: false })
  })
  it('group standard is disabled while the default standard is empty', () => {
    expect(cellState(noStd100, PRE, '', '100ml')).toEqual({
      placeholder: '',
      disabled: true,
      hint: 'Isi harga Standar 100ml dulu',
    })
  })
  it('group standard that already holds a value stays enabled', () => {
    const g = setStandard(setStandard(f, STD, '100ml', ''), PRE, '100ml', '1100000')
    expect(cellState(g, PRE, '', '100ml').disabled).toBe(false)
  })
  it('group line cell without a group standard is disabled and previews the Standar price', () => {
    expect(cellState(f, PRE, EXT, '100ml')).toEqual({
      placeholder: '= Rp 1.050.000 (Standar)',
      disabled: true,
      hint: 'Isi harga Premium 100ml dulu',
    })
  })
  it('group line cell that already holds a value stays enabled', () => {
    const g = setLine(f, PRE, EXT, '100ml', 'Rp 999.000')
    expect(cellState(g, PRE, EXT, '100ml').disabled).toBe(false)
  })
  it('group line cell with a group standard previews that standard', () => {
    expect(cellState(f, PRE, EXT, '110ml')).toEqual({ placeholder: '= Rp 1.250.000', disabled: false })
    expect(cellState(f, PRE, EXT, '120ml')).toEqual({ placeholder: '= Rp 1.400.000', disabled: false })
  })
})

describe('groupsFormProblems', () => {
  it('is empty for the loaded settings', () => {
    expect(groupsFormProblems(load())).toEqual([])
  })

  it('flags a line price typed without its group standard', () => {
    const f = setLine(load(), PRE, EXT, '100ml', 'Rp 999.000')
    expect(groupsFormProblems(f)).toContain('Harga lini Premium 100ml butuh harga standar Premium 100ml')
  })

  it('flags a group standard without a Standar standard', () => {
    const base = load()
    const f = setStandard(setStandard({ ...base, sizes: [...base.sizes, '130ml'] }, STD, '130ml', ''), PRE, '130ml', '1300000')
    expect(groupsFormProblems(f)).toContain('Harga Premium 130ml butuh harga Standar 130ml')
  })

  it('flags a default line price without its standard with the default-group copy', () => {
    const f = setStandard(load(), STD, '120ml', '')
    expect(groupsFormProblems(f)).toContain('Harga lini 120ml butuh harga standar 120ml')
  })

  it('flags a zero price once', () => {
    const f = setStandard(setStandard(load(), PRE, '110ml', '0'), PRE, '120ml', '0')
    expect(groupsFormProblems(f).filter((p) => p === 'Harga bundle harus bilangan bulat > 0')).toHaveLength(1)
  })
})

describe('saveBundleGroups', () => {
  it('adopts the saved revision', async () => {
    const f = load()
    const api = { updateBundleSettings: vi.fn().mockResolvedValue({ revision: 8 }) }
    expect(await saveBundleGroups(api, f, f)).toEqual({ ok: true, revision: 8 })
    expect(api.updateBundleSettings).toHaveBeenCalledWith(expect.objectContaining({ revision: 7 }))
  })

  it('reports a stale save', async () => {
    const f = load()
    const api = { updateBundleSettings: vi.fn().mockRejectedValue(new ApiError(409, STALE)) }
    expect(await saveBundleGroups(api, f, f)).toEqual({ ok: false, error: STALE, stale: true })
  })

  it.each([
    [400, 'Kelompok harga tidak ditemukan. Muat ulang.'],
    [400, 'Outlet tidak ditemukan. Muat ulang.'],
    [400, 'Revisi harga bundle wajib dikirim. Muat ulang.'],
  ])('offers a reload for the %i "%s" error', async (status, text) => {
    const f = load()
    const api = { updateBundleSettings: vi.fn().mockRejectedValue(new ApiError(status, text)) }
    expect(await saveBundleGroups(api, f, f)).toEqual({ ok: false, error: text, stale: true })
  })

  it('passes any other error through verbatim and not as stale', async () => {
    const f = load()
    const other = new ApiError(409, 'Maksimal 5 kelompok harga')
    expect(await saveBundleGroups({ updateBundleSettings: vi.fn().mockRejectedValue(other) }, f, f)).toEqual({
      ok: false,
      error: 'Maksimal 5 kelompok harga',
      stale: false,
    })
    const forbidden = new ApiError(403, 'Hanya admin yang bisa mengubah harga bundle.')
    const r = await saveBundleGroups({ updateBundleSettings: vi.fn().mockRejectedValue(forbidden) }, f, f)
    expect(r).toEqual({ ok: false, error: 'Hanya admin yang bisa mengubah harga bundle.', stale: false })
  })

  it('does not call the server when the form has problems', async () => {
    const f = load()
    const api = { updateBundleSettings: vi.fn() }
    const r = await saveBundleGroups(api, setStandard(f, STD, '120ml', ''), f)
    expect(r.ok).toBe(false)
    expect(api.updateBundleSettings).not.toHaveBeenCalled()
  })
})

describe('groupWriteError', () => {
  it('maps a 404 to the deleted-by-someone-else copy and offers a reload', () => {
    expect(groupWriteError(new ApiError(404, 'not found'), 'x')).toEqual({
      message: 'Kelompok ini sudah dihapus orang lain. Muat ulang.',
      stale: true,
    })
  })

  it('keeps other server text and falls back for non-errors', () => {
    expect(groupWriteError(new ApiError(409, 'Nama kelompok sudah dipakai'), 'x')).toEqual({ message: 'Nama kelompok sudah dipakai', stale: false })
    expect(groupWriteError('boom', 'Gagal')).toEqual({ message: 'Gagal', stale: false })
  })
})

describe('mergeGroupsIntoForm', () => {
  it('merge after a group write keeps the revision', () => {
    const typed = setStandard(load(), PRE, '100ml', '1111111')
    const next: BundleSettings = {
      ...settings,
      revision: 9,
      groups: [...settings.groups.map((g) => (g.id === PRE ? { ...g, name: 'Premium 2' } : g)), mall],
    }
    const m = mergeGroupsIntoForm(typed, next)
    expect(m.revision).toBe(7)
    expect(m.prices[PRE].standard['100ml']).toBe('1111111')
    expect(m.groups.map((g) => g.name)).toEqual(['Standar', 'Premium 2', 'Mall'])
    expect(m.prices[MALL].standard['100ml']).toBe('')
    expect(Object.keys(m.prices[MALL].lines)).toEqual([EXT, PI])
  })

  it('drops a deleted group and sends its outlets back to their saved group', () => {
    const base = load()
    const moved = { ...base, outletGroups: { ...base.outletGroups, [O1]: PRE } }
    const next: BundleSettings = {
      ...settings,
      groups: [settings.groups[0]],
      outlets: settings.outlets.map((o) => ({ ...o, groupId: STD })),
    }
    const m = mergeGroupsIntoForm(moved, next)
    expect(m.groups.map((g) => g.id)).toEqual([STD])
    expect(m.prices[PRE]).toBeUndefined()
    expect(m.outletGroups[O1]).toBe(STD)
  })
})

describe('mergeAfterGroupWrite', () => {
  it('adding a group is not a change and the new group is sent', () => {
    const f = load()
    const m = mergeAfterGroupWrite(f, f, { ...settings, groups: [...settings.groups, mall] })
    expect(changeItems(m.form, m.saved)).toEqual([])
    expect(groupsFormToInput(m.form, m.saved).groups?.map((g) => g.groupId)).toEqual([PRE, MALL])
  })

  it('deleting a priced group without outlets is not a change', () => {
    const base = settingsToGroupsForm({ ...settings, groups: [...settings.groups, mall] })
    const priced = setStandard(base, MALL, '100ml', '1000000')
    const m = mergeAfterGroupWrite(priced, priced, settings)
    expect(m.form.groups.map((g) => g.id)).toEqual([STD, PRE])
    expect(changeItems(m.form, m.saved)).toEqual([])
  })

  it('an outlet unknown to the loaded settings is not a change', () => {
    const O4 = '00000000-0000-4000-8000-0000000000a4'
    const next = { ...settings, outlets: [...settings.outlets, { outletId: O4, name: 'Baru', code: '', isActive: true, groupId: STD }] }
    const f = load()
    const m = mergeAfterGroupWrite(f, f, next)
    expect(changeItems(m.form, m.saved)).toEqual([])
    expect(groupsFormToInput(m.form, m.saved).outletGroups).toEqual([])
  })

  it('a typed Premium edit survives the merge as a price change', () => {
    const f = load()
    const m = mergeAfterGroupWrite(setStandard(f, PRE, '100ml', '1111111'), f, { ...settings, groups: [...settings.groups, mall] })
    expect(m.form.prices[PRE].standard['100ml']).toBe('1111111')
    expect(changeItems(m.form, m.saved)).toEqual(['Harga bundle'])
  })

  it('keeps each side its own revision', () => {
    const f = load()
    const m = mergeAfterGroupWrite(f, { ...f, revision: 5 }, { ...settings, revision: 9 })
    expect(m.form.revision).toBe(7)
    expect(m.saved.revision).toBe(5)
  })
})

describe('afterSaveOk', () => {
  it('leaves nothing pending and adopts the returned revision on both forms', () => {
    const sent = setStandard(load(), PRE, '100ml', '1100000')
    const { saved, form } = afterSaveOk(sent, sent, 8)
    expect(changeItems(form, saved)).toEqual([])
    expect(saved.revision).toBe(8)
    expect(form.revision).toBe(8)
  })

  it('keeps an edit typed while the save was in flight pending, with the new revision', () => {
    const sent = setStandard(load(), PRE, '100ml', '1100000')
    const current = setStandard(sent, PRE, '120ml', '1450000')
    const { saved, form } = afterSaveOk(sent, current, 8)
    expect(saved.prices[PRE].standard['120ml']).toBe('1400000')
    expect(changeItems(form, saved)).toEqual(['Harga bundle'])
    const input = groupsFormToInput(form, saved)
    expect(input.revision).toBe(8)
    expect(input.groups?.find((g) => g.groupId === PRE)?.standard).toContainEqual({ size: '120ml', price: 1450000 })
  })
})

describe('groupWriteUpdaters', () => {
  const next = { ...settings, revision: 3, groups: [...settings.groups, mall] }

  it('keeps a revision a save adopted while the group write was in flight', () => {
    const adopted = { ...load(), revision: 9 }
    const u = groupWriteUpdaters(next)
    expect(u.form(adopted).revision).toBe(9)
    expect(u.saved(adopted).revision).toBe(9)
  })

  it('keeps an edit typed after the click and shows no phantom change', () => {
    const base = load()
    const u = groupWriteUpdaters(next)
    const typed = setStandard(base, STD, '100ml', '999000')
    const form = u.form(typed)
    const saved = u.saved(base)
    expect(form.prices[STD].standard['100ml']).toBe('999000')
    expect(form.groups.map((g) => g.id)).toContain(MALL)
    expect(changeItems(form, saved)).toEqual(['Harga bundle'])
    expect(changeItems(u.form(base), u.saved(base))).toEqual([])
  })
})
