import { ApiError } from '@mandalika/api'
import type { BundleSettings, BundleSettingsInput, BundleSettingsSaved } from '@mandalika/api'
import { effectivePrices, priceFor, type PriceTable } from './effectivePrices'
import { DEFAULT_LARGE_SIZES, money, readPrice } from './bundleSettings'

export type GroupColumn = { id: string; name: string; isDefault: boolean }

/** Raw input text per cell; an empty string means empty. */
export type GroupPricesForm = { standard: Record<string, string>; lines: Record<string, Record<string, string>> }

export type BundleGroupsForm = {
  revision: number
  sizes: string[]
  lines: string[]
  groups: GroupColumn[]
  /** Keyed by group id, one block per column (the default group included). */
  prices: Record<string, GroupPricesForm>
  /** outletId to groupId. */
  outletGroups: Record<string, string>
}

export type CellState = { placeholder: string; disabled: boolean; hint?: string }

const RELOAD_SUFFIX = 'Muat ulang.'
const GROUP_GONE_MESSAGE = 'Kelompok ini sudah dihapus orang lain. Muat ulang.'
const ZERO_PRICE_MESSAGE = 'Harga bundle harus bilangan bulat > 0'

const sizeNum = (size: string): number => Number.parseInt(size, 10) || 0
const bySize = (a: string, b: string): number => sizeNum(a) - sizeNum(b)
const priceText = (price: number): string => String(Math.round(price))
const filled = (text: string | undefined): boolean => (text ?? '').trim() !== ''

const emptyPrices = (sizes: string[], lines: string[]): GroupPricesForm => ({
  standard: Object.fromEntries(sizes.map((size) => [size, ''])),
  lines: Object.fromEntries(lines.map((line) => [line, Object.fromEntries(sizes.map((size) => [size, '']))])),
})

const defaultColumn = (f: BundleGroupsForm): GroupColumn => f.groups.find((g) => g.isDefault) ?? f.groups[0]

/** Loads the server settings: every group gets a full grid of sizes x lines, empty where unpriced. */
export function settingsToGroupsForm(s: BundleSettings): BundleGroupsForm {
  const storedSizes = [
    ...s.standard.map((e) => e.size),
    ...s.linePrices.map((e) => e.size),
    ...s.groups.flatMap((g) => [...g.standard.map((e) => e.size), ...g.linePrices.map((e) => e.size)]),
  ]
  const sizes = [...new Set([...DEFAULT_LARGE_SIZES, ...storedSizes])].sort(bySize)
  const lines = [
    ...new Set([
      ...s.lines.map((l) => l.line),
      ...s.linePrices.map((p) => p.line),
      ...s.groups.flatMap((g) => g.linePrices.map((p) => p.line)),
    ]),
  ]
  const groups = s.groups.map((g) => ({ id: g.id, name: g.name, isDefault: g.isDefault }))
  const prices: Record<string, GroupPricesForm> = {}
  for (const g of s.groups) {
    const block = emptyPrices(sizes, lines)
    // The default group's prices live at the top level of the settings, not in its group entry.
    const standard = g.isDefault ? s.standard : g.standard
    const linePrices = g.isDefault ? s.linePrices : g.linePrices
    for (const e of standard) block.standard[e.size] = priceText(e.price)
    for (const p of linePrices) block.lines[p.line][p.size] = priceText(p.price)
    prices[g.id] = block
  }
  const outletGroups = Object.fromEntries(s.outlets.map((o) => [o.outletId, o.groupId]))
  return { revision: s.revision, sizes, lines, groups, prices, outletGroups }
}

const standardEntries = (f: BundleGroupsForm, p: GroupPricesForm) =>
  f.sizes.filter((size) => filled(p.standard[size])).map((size) => ({ size, price: readPrice(p.standard[size]) }))

const lineEntries = (f: BundleGroupsForm, p: GroupPricesForm) =>
  f.lines.flatMap((line) =>
    f.sizes
      .filter((size) => filled(p.lines[line]?.[size]))
      .map((size) => ({ line, size, price: readPrice(p.lines[line][size]) })),
  )

/** The save body: empty cells are dropped, every non-default group is sent, only moved outlets are listed. */
export function groupsFormToInput(f: BundleGroupsForm, saved: BundleGroupsForm): BundleSettingsInput {
  const def = defaultColumn(f)
  const defPrices = f.prices[def.id]
  return {
    standard: standardEntries(f, defPrices),
    linePrices: lineEntries(f, defPrices),
    revision: f.revision,
    groups: f.groups
      .filter((g) => !g.isDefault)
      .map((g) => ({ groupId: g.id, standard: standardEntries(f, f.prices[g.id]), linePrices: lineEntries(f, f.prices[g.id]) })),
    outletGroups: Object.keys(f.outletGroups)
      .filter((outletId) => f.outletGroups[outletId] !== saved.outletGroups[outletId])
      .map((outletId) => ({ outletId, groupId: f.outletGroups[outletId] })),
  }
}

/** Same copy as the server validation, so a problem reads the same before and after saving. */
export function groupsFormProblems(f: BundleGroupsForm): string[] {
  const out: string[] = []
  const def = defaultColumn(f)
  const defPrices = f.prices[def.id]
  const zero = (text: string | undefined) => filled(text) && readPrice(text ?? '') <= 0
  for (const g of f.groups) {
    const p = f.prices[g.id]
    if (Object.values(p.standard).some(zero) || Object.values(p.lines).some((l) => Object.values(l).some(zero))) {
      out.push(ZERO_PRICE_MESSAGE)
    }
  }
  for (const g of f.groups) {
    const p = f.prices[g.id]
    if (!g.isDefault) {
      for (const size of f.sizes) {
        if (filled(p.standard[size]) && !filled(defPrices.standard[size])) {
          out.push(`Harga ${g.name} ${size} butuh harga ${def.name} ${size}`)
        }
      }
    }
    for (const line of f.lines) {
      for (const size of f.sizes) {
        if (!filled(p.lines[line]?.[size]) || filled(p.standard[size])) continue
        out.push(
          g.isDefault
            ? `Harga lini ${size} butuh harga standar ${size}`
            : `Harga lini ${g.name} ${size} butuh harga standar ${g.name} ${size}`,
        )
      }
    }
  }
  return [...new Set(out)]
}

/** Parsed prices of one column; only positive cells count, like the server. */
function tableOf(f: BundleGroupsForm, groupId: string): PriceTable {
  const p = f.prices[groupId]
  const standard: Record<string, number> = {}
  for (const size of f.sizes) if (readPrice(p.standard[size] ?? '') > 0) standard[size] = readPrice(p.standard[size])
  const lines: Record<string, Record<string, number>> = {}
  for (const line of f.lines) {
    for (const size of f.sizes) {
      const price = readPrice(p.lines[line]?.[size] ?? '')
      if (price > 0) lines[line] = { ...lines[line], [size]: price }
    }
  }
  return { standard, lines }
}

/** What a cell shows when empty and whether it can be typed in. `line` is '' for the standard row. */
export function cellState(f: BundleGroupsForm, groupId: string, line: string, size: string): CellState {
  const def = defaultColumn(f)
  const group = f.groups.find((g) => g.id === groupId) ?? def
  const standar = tableOf(f, def.id)
  const own = tableOf(f, group.id)
  const defStd = standar.standard[size]
  const text = line === '' ? f.prices[group.id].standard[size] : f.prices[group.id].lines[line]?.[size]
  const hasValue = filled(text)

  if (group.isDefault) {
    if (line === '') return { placeholder: 'Rp 0', disabled: false }
    return { placeholder: defStd ? `= ${money(defStd)}` : '', disabled: false }
  }
  if (line === '') {
    if (defStd) return { placeholder: `= ${money(defStd)} (${def.name})`, disabled: false }
    if (hasValue) return { placeholder: '', disabled: false }
    return { placeholder: '', disabled: true, hint: `Isi harga ${def.name} ${size} dulu` }
  }
  const fallback = priceFor(effectivePrices(standar, own), line, size)
  const owner = own.standard[size] ? '' : ` (${def.name})`
  const placeholder = fallback ? `= ${money(fallback)}${owner}` : ''
  if (own.standard[size] || hasValue) return { placeholder, disabled: false }
  return { placeholder, disabled: true, hint: `Isi harga ${group.name} ${size} dulu` }
}

/**
 * Folds the groups of a fresh settings response into the form after a group dialog write.
 * Typed values and the form's own revision stay: group writes do not advance the revision.
 */
export function mergeGroupsIntoForm(f: BundleGroupsForm, s: BundleSettings): BundleGroupsForm {
  const groups = s.groups.map((g) => ({ id: g.id, name: g.name, isDefault: g.isDefault }))
  const prices: Record<string, GroupPricesForm> = {}
  for (const g of groups) prices[g.id] = f.prices[g.id] ?? emptyPrices(f.sizes, f.lines)
  const kept = new Set(groups.map((g) => g.id))
  const outletGroups: Record<string, string> = {}
  for (const o of s.outlets) {
    const mine = f.outletGroups[o.outletId]
    outletGroups[o.outletId] = mine !== undefined && kept.has(mine) ? mine : o.groupId
  }
  return { ...f, groups, prices, outletGroups }
}

/**
 * THE call after any group create, rename or delete: merges the fresh settings into both the
 * form and the saved form, so changeItems sees no difference the user did not make. Each keeps
 * its own revision.
 */
export function mergeAfterGroupWrite(
  form: BundleGroupsForm,
  saved: BundleGroupsForm,
  s: BundleSettings,
): { form: BundleGroupsForm; saved: BundleGroupsForm } {
  return { form: mergeGroupsIntoForm(form, s), saved: mergeGroupsIntoForm(saved, s) }
}

/**
 * The same merge as mergeAfterGroupWrite, as updaters for setForm / setSaved. A group write
 * resolves after the render that started it, so merging into the LATEST state (not a captured
 * copy) keeps a revision adopted by a save and any edit typed meanwhile.
 */
export function groupWriteUpdaters(s: BundleSettings): {
  form: (f: BundleGroupsForm) => BundleGroupsForm
  saved: (f: BundleGroupsForm) => BundleGroupsForm
} {
  return { form: (f) => mergeGroupsIntoForm(f, s), saved: (f) => mergeGroupsIntoForm(f, s) }
}

/** Everything that is a price, as comparable text. */
const priceSignature = (f: BundleGroupsForm, saved: BundleGroupsForm): string => {
  const { standard, linePrices, groups } = groupsFormToInput(f, saved)
  return JSON.stringify({ standard, linePrices, groups })
}

/** The SaveBar items: what differs from the saved form. */
export function changeItems(f: BundleGroupsForm, saved: BundleGroupsForm): string[] {
  const items: string[] = []
  if (priceSignature(f, saved) !== priceSignature(saved, saved)) items.push('Harga bundle')
  if ((groupsFormToInput(f, saved).outletGroups ?? []).length > 0) items.push('Kelompok outlet')
  return items
}

/** The server asks for a reload ("... Muat ulang."): the stale 409 and the 400s for a group or outlet someone else removed. */
const asksReload = (e: unknown): boolean => e instanceof ApiError && e.message.endsWith(RELOAD_SUFFIX)

/** The message of a failed group rename or delete; a 404 means another admin deleted the group first. */
export function groupWriteError(e: unknown, fallback: string): { message: string; stale: boolean } {
  if (e instanceof ApiError && e.status === 404) return { message: GROUP_GONE_MESSAGE, stale: true }
  return { message: e instanceof Error ? e.message : fallback, stale: asksReload(e) }
}

type SaveApi = { updateBundleSettings: (body: BundleSettingsInput) => Promise<BundleSettingsSaved> }

/** Saves the form; on success the caller adopts the returned revision. The server's own text is the error message. */
export async function saveBundleGroups(
  api: SaveApi,
  f: BundleGroupsForm,
  saved: BundleGroupsForm,
): Promise<{ ok: true; revision: number } | { ok: false; error: string; stale: boolean }> {
  const problems = groupsFormProblems(f)
  if (problems.length > 0) return { ok: false, error: problems[0], stale: false }
  try {
    const res = await api.updateBundleSettings(groupsFormToInput(f, saved))
    return { ok: true, revision: res.revision }
  } catch (e: unknown) {
    const { message, stale } = groupWriteError(e, 'Gagal menyimpan harga bundle. Coba lagi.')
    return { ok: false, error: message, stale }
  }
}

/**
 * After a successful save: `saved` is what was sent, `form` is what is on screen now, both at the
 * returned revision. Edits typed while the save was in flight stay pending, and a second save sends the new revision.
 */
export function afterSaveOk(
  sent: BundleGroupsForm,
  current: BundleGroupsForm,
  revision: number,
): { saved: BundleGroupsForm; form: BundleGroupsForm } {
  return { saved: { ...sent, revision }, form: { ...current, revision } }
}
