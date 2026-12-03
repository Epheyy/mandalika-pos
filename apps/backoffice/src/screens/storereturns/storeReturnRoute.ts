import { buildHash } from '../../lib/router/hash'
import { isUuidSegment, segmentAfter } from '../../lib/router/tabs'
import type { ListSchema } from '../../lib/router/useListState'

/** Retur ke Gudang's views, as paths under #/retur-gudang. */
export type StoreReturnView =
  | { kind: 'list' }
  | { kind: 'create' }
  | { kind: 'detail'; id: string }
  | { kind: 'edit'; id: string }

export const STORE_RETURN_BASE = ['retur-gudang'] as const

/** "" = list, "/baru" = new Retur, "/<id>" = detail, "/<id>/ubah" = edit that draft. A segment that is not a uuid is the list. */
export function storeReturnViewFromPath(path: readonly string[]): StoreReturnView {
  const first = segmentAfter(path, STORE_RETURN_BASE)
  if (first === undefined) return { kind: 'list' }
  if (first === 'baru') return { kind: 'create' }
  if (!isUuidSegment(first)) return { kind: 'list' }
  return segmentAfter(path, STORE_RETURN_BASE, 1) === 'ubah' ? { kind: 'edit', id: first } : { kind: 'detail', id: first }
}

export function storeReturnHash(view: StoreReturnView): string {
  switch (view.kind) {
    case 'list':
      return buildHash(STORE_RETURN_BASE)
    case 'create':
      return buildHash([...STORE_RETURN_BASE, 'baru'])
    case 'detail':
      return buildHash([...STORE_RETURN_BASE, view.id])
    case 'edit':
      return buildHash([...STORE_RETURN_BASE, view.id, 'ubah'])
  }
}

// ---- list state: #/retur-gudang?tab=&status=&q=&hal=&per= ------------------------------------------------
// Defaults stay out of the URL; junk values fall back to them.

export const STORE_RETURN_PAGE_SIZES = [25, 50, 100] as const
const STORE_RETURN_STATUSES = ['draft', 'submitted', 'approved', 'sent', 'checked_in', 'rejected', 'cancelled'] as const
export type StoreReturnStatusFilter = (typeof STORE_RETURN_STATUSES)[number]
export type StoreReturnTab = 'outlet' | 'masuk'

export interface StoreReturnListQuery extends Record<string, string | number | boolean> {
  tab: string
  status: string
  q: string
  hal: number
  per: number
}
export const STORE_RETURN_LIST_SCHEMA: ListSchema<StoreReturnListQuery> = {
  tab: { key: 'tab', default: 'outlet' },
  status: { key: 'status', default: '' },
  q: { key: 'q', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: 25 },
}

export const storeReturnTabOf = (raw: string): StoreReturnTab => (raw === 'masuk' ? 'masuk' : 'outlet')

export const storeReturnStatusOf = (raw: string): StoreReturnStatusFilter | '' =>
  (STORE_RETURN_STATUSES as readonly string[]).includes(raw) ? (raw as StoreReturnStatusFilter) : ''

export const storeReturnPageOf = (raw: number): number => (Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1)

export const storeReturnSizeOf = (raw: number): number =>
  (STORE_RETURN_PAGE_SIZES as readonly number[]).includes(raw) ? raw : STORE_RETURN_PAGE_SIZES[0]

/** The list entry, whatever filters it carries: where "Kembali" from a Retur should land. */
export const isStoreReturnListPath = (path: readonly string[]): boolean => storeReturnViewFromPath(path).kind === 'list'
