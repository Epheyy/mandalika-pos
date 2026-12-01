import type { StockIoDirection } from '@mandalika/api'
import { buildHash } from '../../lib/router/hash'
import { isUuidSegment, segmentAfter } from '../../lib/router/tabs'
import { decodeSku, encodeSku } from '../inventory/kartuStokUrl'

export interface StockIoPrefill {
  productId: string
  variantSize: string
  direction?: StockIoDirection
}

/** Stok Masuk/Keluar views, as paths under #/inventori/stok-masuk-keluar. */
export type StockIoView =
  | { kind: 'list'; outletId?: string }
  | { kind: 'create'; outletId?: string; prefill?: StockIoPrefill }
  | { kind: 'detail'; id: string; outletId?: string }
  | { kind: 'edit'; id: string; outletId?: string }

export const STOCK_IO_BASE = ['inventori', 'stok-masuk-keluar'] as const

const DIRECTION_PARAM: Readonly<Record<StockIoDirection, string>> = { in: 'masuk', out: 'keluar' }

/** `lokasi=outlet:<id>`; anything else (a warehouse, a non-uuid) names no outlet. */
function outletOf(query: URLSearchParams): string | undefined {
  const raw = query.get('lokasi') ?? ''
  if (!raw.startsWith('outlet:')) return undefined
  const id = raw.slice('outlet:'.length)
  return isUuidSegment(id) ? id : undefined
}

function prefillOf(query: URLSearchParams): StockIoPrefill | undefined {
  const sku = decodeSku(query.get('produk') ?? '')
  if (!sku) return undefined
  const arah = query.get('arah')
  const direction = arah === 'masuk' ? 'in' : arah === 'keluar' ? 'out' : undefined
  return { ...sku, ...(direction ? { direction } : {}) }
}

/** "" = list, "/baru" = new document, "/<id>" = detail, "/<id>/ubah" = edit. A segment that is not a uuid is the list. */
export function stockIoViewFromPath(path: readonly string[], query: URLSearchParams): StockIoView {
  const outletId = outletOf(query)
  const first = segmentAfter(path, STOCK_IO_BASE)
  if (first === undefined) return { kind: 'list', ...(outletId ? { outletId } : {}) }
  if (first === 'baru') {
    const prefill = prefillOf(query)
    return { kind: 'create', ...(outletId ? { outletId } : {}), ...(prefill ? { prefill } : {}) }
  }
  if (!isUuidSegment(first)) return { kind: 'list' }
  const at = outletId ? { outletId } : {}
  return segmentAfter(path, STOCK_IO_BASE, 1) === 'ubah' ? { kind: 'edit', id: first, ...at } : { kind: 'detail', id: first, ...at }
}

export function stockIoHash(view: StockIoView): string {
  switch (view.kind) {
    case 'list':
      return buildHash(STOCK_IO_BASE, { lokasi: view.outletId ? `outlet:${view.outletId}` : undefined })
    case 'create':
      return buildHash([...STOCK_IO_BASE, 'baru'], {
        lokasi: view.outletId ? `outlet:${view.outletId}` : undefined,
        produk: view.prefill ? encodeSku(view.prefill) : undefined,
        arah: view.prefill?.direction ? DIRECTION_PARAM[view.prefill.direction] : undefined,
      })
    case 'detail':
      return buildHash([...STOCK_IO_BASE, view.id], { lokasi: view.outletId ? `outlet:${view.outletId}` : undefined })
    case 'edit':
      return buildHash([...STOCK_IO_BASE, view.id, 'ubah'], { lokasi: view.outletId ? `outlet:${view.outletId}` : undefined })
  }
}

/** The outlet a new document from the list belongs to: the URL's, else the active one (single-outlet and covered managers have no switcher choice), else the picked one. */
export function newDocumentOutlet(routeOutletId: string | undefined, activeOutletId: string | null, picked: string): string | null {
  return routeOutletId ?? activeOutletId ?? (picked || null)
}

/** The hash that starts a Stok Masuk/Keluar document for an outlet, optionally prefilled with a stock row. A warehouse has no stock in/out: null. */
export function stockIoLinkFor(
  location: { kind: 'outlet' | 'warehouse'; id: string },
  row?: { productId: string; variantSize: string },
  direction?: StockIoDirection,
): string | null {
  if (location.kind !== 'outlet') return null
  return stockIoHash({
    kind: 'create',
    outletId: location.id,
    ...(row ? { prefill: { productId: row.productId, variantSize: row.variantSize, ...(direction ? { direction } : {}) } } : {}),
  })
}
