import type { components } from '@mandalika/api'

type SyncPosLayout = components['schemas']['SyncPosLayout']
type Product = components['schemas']['Product']

export type LayoutFontSize = 'md' | 'lg'
export type LayoutGridCols = 2 | 3 | 4 | 6

/** Synthetic tab id for the "Cepat" (quick buttons) tab. */
export const QUICK_TAB_ID = '__cepat__'

export interface EffectiveLayout {
  name: string
  fontSize: LayoutFontSize
  gridCols: LayoutGridCols
  showPrice: boolean
  showStock: boolean
  showVariants: boolean
  categoryOrder: readonly string[]
  hiddenCategoryIds: ReadonlySet<string>
  productOrder: readonly string[]
  quickButtons: readonly { productId: string; size: string }[]
}

export const STANDAR_LAYOUT: EffectiveLayout = {
  name: 'Standar',
  fontSize: 'md',
  gridCols: 4,
  showPrice: true,
  showStock: true,
  showVariants: false,
  categoryOrder: [],
  hiddenCategoryIds: new Set<string>(),
  productOrder: [],
  quickButtons: [],
}

const FONT_SIZES: readonly LayoutFontSize[] = ['md', 'lg']
const GRID_COLS: readonly LayoutGridCols[] = [2, 3, 4, 6]

function pickOne<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function pickStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function pickButtons(value: unknown): { productId: string; size: string }[] {
  if (!Array.isArray(value)) return []
  const out: { productId: string; size: string }[] = []
  for (const b of value) {
    if (b && typeof b.productId === 'string' && typeof b.size === 'string') out.push({ productId: b.productId, size: b.size })
  }
  return out
}

/** Resolves the pulled layout to render values; every field falls back to Standar on its own. */
export function effectiveLayout(layout: SyncPosLayout | undefined): EffectiveLayout {
  if (!layout) return STANDAR_LAYOUT
  const name = typeof layout.name === 'string' && layout.name.trim() !== '' ? layout.name : STANDAR_LAYOUT.name
  return {
    name,
    fontSize: pickOne(FONT_SIZES, layout.fontSize, STANDAR_LAYOUT.fontSize),
    gridCols: pickOne(GRID_COLS, layout.gridCols, STANDAR_LAYOUT.gridCols),
    showPrice: pickBool(layout.showPrice, STANDAR_LAYOUT.showPrice),
    showStock: pickBool(layout.showStock, STANDAR_LAYOUT.showStock),
    showVariants: pickBool(layout.showVariants, STANDAR_LAYOUT.showVariants),
    categoryOrder: pickStrings(layout.categoryOrder),
    hiddenCategoryIds: new Set(pickStrings(layout.hiddenCategoryIds)),
    productOrder: pickStrings(layout.productOrder),
    quickButtons: pickButtons(layout.quickButtons),
  }
}

export function fontPx(size: LayoutFontSize): 16 | 18 {
  return size === 'lg' ? 18 : 16
}

/** Listed ids first (in list order, unknown ids ignored), then the rest in input order. Stable.
 *  Twin: apps/backoffice/src/screens/settings/tataLetak/layoutEditor.ts orderedCategories (C-9 rule; covers categories and products) — keep identical. */
function orderById<T extends { id: string }>(items: readonly T[], order: readonly string[]): T[] {
  if (order.length === 0) return [...items]
  const byId = new Map(items.map((i) => [i.id, i]))
  const seen = new Set<string>()
  const head: T[] = []
  for (const id of order) {
    const item = byId.get(id)
    if (item && !seen.has(id)) {
      seen.add(id)
      head.push(item)
    }
  }
  return [...head, ...items.filter((i) => !seen.has(i.id))]
}

export function orderCategories<T extends { id: string }>(
  cats: readonly T[],
  order: readonly string[],
  hidden: ReadonlySet<string>,
): T[] {
  return orderById(cats, order).filter((c) => !hidden.has(c.id))
}

export function orderProducts<T extends { id: string }>(products: readonly T[], order: readonly string[]): T[] {
  return orderById(products, order)
}

export interface QuickItem {
  key: string
  product: Product
  size: string
}

/** Quick buttons the cashier can actually tap, in layout order. Sold-out sizes stay (the tile shows them). */
export function visibleQuickItems(buttons: EffectiveLayout['quickButtons'], products: readonly Product[]): QuickItem[] {
  const byId = new Map(products.map((p) => [p.id, p]))
  const seen = new Set<string>()
  const out: QuickItem[] = []
  for (const b of buttons) {
    const key = `${b.productId}|${b.size}`
    if (seen.has(key)) continue
    const product = byId.get(b.productId)
    if (!product || product.isActive === false) continue
    const variant = product.variants.find((v) => v.size === b.size)
    if (!variant || variant.isActive === false) continue
    seen.add(key)
    out.push({ key, product, size: b.size })
  }
  return out
}

export function initialTab(quickCount: number): string | null {
  return quickCount > 0 ? QUICK_TAB_ID : null
}

/** What the grid shows. Cepat yields to Semua while searching or favourites-only; never writes selection state. */
export function viewTabFor(selected: string | null, searchQuery: string, favouritesOnly: boolean): string | null {
  if (selected === QUICK_TAB_ID && (searchQuery.trim() !== '' || favouritesOnly)) return null
  return selected
}

// Content is compared, not id/version: a size rename changes resolved buttons without a version bump.
const serialised = new WeakMap<object, string>()

function contentOf(layout: SyncPosLayout | undefined): string {
  // A stored snapshot may hold a non-object (WeakMap.set would throw on a primitive).
  if (!layout || typeof layout !== 'object') return JSON.stringify(layout ?? null)
  let s = serialised.get(layout)
  if (s === undefined) {
    s = JSON.stringify(layout)
    serialised.set(layout, s)
  }
  return s
}

/** Applies a pulled layout only while the cart is empty; same content keeps the applied reference. */
export function nextAppliedLayout(
  applied: SyncPosLayout | undefined,
  incoming: SyncPosLayout | undefined,
  cartEmpty: boolean,
): SyncPosLayout | undefined {
  if (contentOf(applied) === contentOf(incoming)) return applied
  return cartEmpty ? incoming : applied
}
