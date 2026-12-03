import type { DeadStockParams, DeadStockRow, DeadStockSummary } from '@mandalika/api'
import { dayInZone } from '../../lib/businessDay'
import type { ListSchema } from '../../lib/router/useListState'
import { kartuStokHash } from './kartuStokUrl'
import { relativeDaysLabel } from './stockHealth'

export const DAFTAR_PAGE_SIZE = 25

export type DaftarState = { outlet: string; batas: string; q: string; hal: number; per: number }

/** `#/inventori/stok/daftar-stok?outlet=&batas=&q=&hal=&per=`. Empty `outlet` is the default scope and empty `batas`
 *  the saved cut-off, so neither appears in the URL until the user changes it. */
export const DAFTAR_SCHEMA: ListSchema<DaftarState> = {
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

/**
 * The dead-stock read for a screen state. A user who may view the combined scope gets `all` until an outlet is
 * chosen; anyone else gets the chosen or the active outlet, never `all`; a user with neither sends no outlet.
 * `deadDays` is left out for the saved cut-off, so the server answers with it (and the saved value never has to
 * enter the query deps).
 */
export function deadStockQuery(state: DaftarState, allowCombined: boolean, activeOutletId: string | null): DeadStockParams {
  const outletId = state.outlet || (allowCombined ? 'all' : (activeOutletId ?? ''))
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
