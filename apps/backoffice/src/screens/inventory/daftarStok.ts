import type { DeadStockParams, DeadStockRow, DeadStockSummary, StockLevelRow, StockLevelsParams, StockLevelsSummary } from '@mandalika/api'
import { dayInZone, shiftDay } from '../../lib/businessDay'
import type { ListSchema } from '../../lib/router/useListState'
import { kartuStokHash } from './kartuStokUrl'
import { relativeDaysLabel } from './stockHealth'

export const DAFTAR_PAGE_SIZE = 25

export type DaftarState = { daftar: string; outlet: string; batas: string; q: string; hal: number; per: number }

/** `#/inventori/stok/daftar-stok?daftar=&outlet=&batas=&q=&hal=&per=`. Empty `outlet` is the default scope and empty
 *  `batas` the saved cut-off, so neither appears in the URL until the user changes it; `daftar` defaults to Stok mati. */
export const DAFTAR_SCHEMA: ListSchema<DaftarState> = {
  daftar: { key: 'daftar', default: 'mati' },
  outlet: { key: 'outlet', default: '' },
  batas: { key: 'batas', default: '' },
  q: { key: 'q', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: DAFTAR_PAGE_SIZE },
}

/** The outlet the screen is scoped to when the Outlet filter holds no override: the switcher choice, else (as
 *  OutletSwitcher does) '' for the combined scope or the home outlet. One value for the select and the query. */
export function scopeOutletId(outletId: string | null, allowCombined: boolean, homeOutletId: string | null): string {
  return outletId ?? (allowCombined ? '' : (homeOutletId ?? ''))
}

/** What the Outlet select shows: exactly the scope the query loads. A user who may view the combined scope sees
 *  "Semua outlet" ('') until an outlet is picked, whatever the switcher holds; anyone else sees the picked or scope outlet. */
export function outletSelectValue(state: DaftarState, allowCombined: boolean, scope: string): string {
  return state.outlet || (allowCombined ? '' : scope)
}

export const LIST_KINDS = [
  { id: 'mati', label: 'Stok mati' },
  { id: 'rendah', label: 'Stok rendah' },
  { id: 'berlebih', label: 'Stok berlebih' },
] as const

export type ListKind = (typeof LIST_KINDS)[number]['id']

/** The list the picker shows; an unknown URL value reads as Stok mati. */
export function listKind(state: DaftarState): ListKind {
  return LIST_KINDS.find((k) => k.id === state.daftar)?.id ?? 'mati'
}

/** The outlet to ask for: a user who may view the combined scope gets `all` until an outlet is chosen; anyone else
 *  the chosen or the active outlet, never `all`; '' (send nothing) for a user with neither. */
export function outletParam(state: DaftarState, allowCombined: boolean, activeOutletId: string | null): string {
  return state.outlet || (allowCombined ? 'all' : (activeOutletId ?? ''))
}

/**
 * The dead-stock read for a screen state. A user who may view the combined scope gets `all` until an outlet is
 * chosen; anyone else gets the chosen or the active outlet, never `all`; a user with neither sends no outlet.
 * `deadDays` is left out for the saved cut-off, so the server answers with it (and the saved value never has to
 * enter the query deps).
 */
export function deadStockQuery(state: DaftarState, allowCombined: boolean, activeOutletId: string | null): DeadStockParams {
  const outletId = outletParam(state, allowCombined, activeOutletId)
  const q = state.q.trim()
  return {
    ...(outletId ? { outletId } : {}),
    ...(state.batas ? { deadDays: Number(state.batas) } : {}),
    ...(q ? { q } : {}),
    page: Math.max(1, state.hal),
    limit: state.per,
  }
}

/** `4 bln lalu (126 hari)`; under a month the relative label already is the day count. */
export function lastSoldListLabel(daysSinceSale?: number): string {
  if (daysSinceSale === undefined) return 'Belum pernah terjual'
  const relative = relativeDaysLabel(daysSinceSale)
  return daysSinceSale < 30 ? relative : `${relative} (${daysSinceSale} hari)`
}

const NUMBER = new Intl.NumberFormat('id-ID')

export function summaryLine(s: DeadStockSummary): string {
  return `${NUMBER.format(s.variants)} varian · ${NUMBER.format(s.units)} unit · ${NUMBER.format(s.outlets)} outlet`
}

/** The Kartu Stok of the row's outlet and SKU, from the outlet-zone day of the last sale (else of the stocked-since
 *  day) to today, so the last sale is in view. */
export function cardLinkFor(row: DeadStockRow, zone: string, nowIso: string): string {
  return kartuStokHash({
    sku: { productId: row.productId, variantSize: row.variantSize },
    locationKey: `outlet:${row.outletId}`,
    fromDay: dayInZone(row.lastSoldAt ?? row.stockedSince, zone),
    toDay: dayInZone(nowIso, zone),
    label: `${row.productName} · ${row.variantSize}${row.sku ? ` (${row.sku})` : ''}`,
  })
}

/** The Stok rendah / Stok berlebih read for a screen state: same outlet scope rules as Stok mati, no cut-off. */
export function stockLevelsQuery(state: DaftarState, kind: 'low' | 'over', allowCombined: boolean, activeOutletId: string | null): StockLevelsParams {
  const outletId = outletParam(state, allowCombined, activeOutletId)
  const q = state.q.trim()
  return {
    kind,
    ...(outletId ? { outletId } : {}),
    ...(q ? { q } : {}),
    page: Math.max(1, state.hal),
    limit: state.per,
  }
}

/** The Min number and where it came from: `PAR` for a set PAR, `hitung` for the calculated minimum, no source when there is no Min (`-`). */
export function minParts(row: StockLevelRow): { value: string; source: 'PAR' | 'hitung' | null } {
  if (row.min === undefined) return { value: '-', source: null }
  return { value: String(row.min), source: row.minSource === 'par' ? 'PAR' : 'hitung' }
}

/** Average sold per day to one decimal, decimal comma; a positive average that rounds to 0 reads `<0,1`. */
export function avgPerDayLabel(sold: number, days: number): string {
  if (sold <= 0) return '0'
  const tenths = Math.round((sold * 10) / Math.max(1, days))
  if (tenths === 0) return '<0,1'
  return `${Math.floor(tenths / 10)},${tenths % 10}`
}

export function levelsSummaryLine(s: StockLevelsSummary, kind: 'low' | 'over'): string {
  const base = `${NUMBER.format(s.variants)} varian · ${NUMBER.format(s.outlets)} outlet`
  return kind === 'low' ? `${base} · saran ${NUMBER.format(s.saranUnits)} unit` : base
}

/** The Kartu Stok of the row's outlet and SKU over the 30 outlet-zone days ending today (the sales window the rates use). */
export function levelsCardLinkFor(
  row: Pick<StockLevelRow, 'outletId' | 'productId' | 'variantSize' | 'productName' | 'sku'>,
  zone: string,
  nowIso: string,
): string {
  const today = dayInZone(nowIso, zone)
  return kartuStokHash({
    sku: { productId: row.productId, variantSize: row.variantSize },
    locationKey: `outlet:${row.outletId}`,
    fromDay: shiftDay(today, -29),
    toDay: today,
    label: `${row.productName} · ${row.variantSize}${row.sku ? ` (${row.sku})` : ''}`,
  })
}
