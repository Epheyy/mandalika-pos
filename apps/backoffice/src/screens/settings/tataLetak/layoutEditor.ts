import { ApiError } from '@mandalika/api'
import type { Api, Category, Outlet, PosLayout, PosLayoutConfig, PosLayoutInput, Product } from '@mandalika/api'

export const QUICK_BUTTONS_MAX = 24
export const VIRTUAL_STANDAR_KEY = 'standar-virtual'
export const STALE_LAYOUT_COPY = 'Tata letak ini sudah diubah di tempat lain. Muat ulang lalu ulangi.'
export const CATEGORY_ORDER_NOTE =
  'Urutan ini menggantikan urutan di Produk › Kategori. Menyembunyikan kategori hanya menghilangkan tabnya. Produk tetap muncul di Semua dan pencarian.'

const STANDAR_NAME = 'Standar'

/** The built-in Standar defaults (Global Constraints P-2). */
export const STANDAR_CONFIG: PosLayoutConfig = {
  fontSize: 'md',
  gridCols: 4,
  showPrice: true,
  showStock: true,
  showVariants: false,
  categoryOrder: [],
  hiddenCategoryIds: [],
  productOrder: [],
  quickButtons: [],
}

export interface LayoutCatalog {
  categories: Category[]
  products: Product[]
}

export interface EditorState {
  layoutId: string | null
  name: string
  isDefault: boolean
  version: number | null
  config: PosLayoutConfig
  dirty: boolean
}

export type EditorAction =
  | { type: 'load'; layout: PosLayout }
  | { type: 'loadVirtualStandar' }
  | { type: 'newLayout'; name: string }
  | { type: 'duplicate'; name: string }
  | { type: 'rename'; name: string }
  | { type: 'setFontSize'; value: 'md' | 'lg' }
  | { type: 'setGridCols'; value: 2 | 3 | 4 | 6 }
  | { type: 'setShow'; field: 'showPrice' | 'showStock' | 'showVariants'; value: boolean }
  | { type: 'setCategoryOrder'; ids: string[] }
  | { type: 'toggleHidden'; id: string }
  | { type: 'addProduct'; id: string }
  | { type: 'removeProduct'; id: string }
  | { type: 'moveProduct'; from: number; to: number }
  | { type: 'addQuickButton'; variantId: string }
  | { type: 'removeQuickButton'; variantId: string }
  | { type: 'moveQuickButton'; from: number; to: number }

const cloneConfig = (c: PosLayoutConfig): PosLayoutConfig => ({
  ...c,
  categoryOrder: [...c.categoryOrder],
  hiddenCategoryIds: [...c.hiddenCategoryIds],
  productOrder: [...c.productOrder],
  quickButtons: c.quickButtons.map((b) => ({ ...b })),
})

function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item as T)
  return next
}

const withConfig = (s: EditorState, patch: Partial<PosLayoutConfig>): EditorState => ({
  ...s,
  config: { ...s.config, ...patch },
  dirty: true,
})

export function editorReducer(s: EditorState, a: EditorAction): EditorState {
  const c = s.config
  switch (a.type) {
    case 'load':
      return { layoutId: a.layout.id, name: a.layout.name, isDefault: a.layout.isDefault, version: a.layout.version, config: cloneConfig(a.layout.config), dirty: false }
    case 'loadVirtualStandar':
      return { layoutId: null, name: STANDAR_NAME, isDefault: true, version: null, config: cloneConfig(STANDAR_CONFIG), dirty: false }
    case 'newLayout':
      return { layoutId: null, name: a.name, isDefault: false, version: null, config: cloneConfig(STANDAR_CONFIG), dirty: false }
    case 'duplicate':
      return { layoutId: null, name: a.name, isDefault: false, version: null, config: cloneConfig(c), dirty: true }
    case 'rename':
      return { ...s, name: a.name, dirty: true }
    case 'setFontSize':
      return withConfig(s, { fontSize: a.value })
    case 'setGridCols':
      return withConfig(s, { gridCols: a.value })
    case 'setShow':
      return withConfig(s, { [a.field]: a.value })
    case 'setCategoryOrder':
      return withConfig(s, { categoryOrder: [...a.ids] })
    case 'toggleHidden':
      return withConfig(s, {
        hiddenCategoryIds: c.hiddenCategoryIds.includes(a.id) ? c.hiddenCategoryIds.filter((id) => id !== a.id) : [...c.hiddenCategoryIds, a.id],
      })
    case 'addProduct':
      return c.productOrder.includes(a.id) ? s : withConfig(s, { productOrder: [...c.productOrder, a.id] })
    case 'removeProduct':
      return withConfig(s, { productOrder: c.productOrder.filter((id) => id !== a.id) })
    case 'moveProduct':
      return withConfig(s, { productOrder: move(c.productOrder, a.from, a.to) })
    case 'addQuickButton':
      if (c.quickButtons.length >= QUICK_BUTTONS_MAX || c.quickButtons.some((b) => b.variantId === a.variantId)) return s
      return withConfig(s, { quickButtons: [...c.quickButtons, { variantId: a.variantId }] })
    case 'removeQuickButton':
      return withConfig(s, { quickButtons: c.quickButtons.filter((b) => b.variantId !== a.variantId) })
    case 'moveQuickButton':
      return withConfig(s, { quickButtons: move(c.quickButtons, a.from, a.to) })
  }
}

/** Listed ids first (in list order, unknown ids ignored), then the rest in input order.
 *  Twin: apps/pos/src/cashier/posLayout.ts orderById (C-9 ordering rule) — keep identical. */
export function orderedCategories<T extends { id: string }>(categories: readonly T[], order: readonly string[]): T[] {
  if (order.length === 0) return [...categories]
  const byId = new Map(categories.map((cat) => [cat.id, cat]))
  const seen = new Set<string>()
  const head: T[] = []
  for (const id of order) {
    const cat = byId.get(id)
    if (cat && !seen.has(id)) {
      seen.add(id)
      head.push(cat)
    }
  }
  return [...head, ...categories.filter((cat) => !seen.has(cat.id))]
}

export function catalogMatches(product: Product, term: string): boolean {
  const q = term.trim().toLocaleLowerCase('id')
  return product.name.toLocaleLowerCase('id').includes(q)
    || product.variants.some(v => v.sku?.toLocaleLowerCase('id').includes(q))
}

export const quickCounter = (n: number): string => `${n}/${QUICK_BUTTONS_MAX}`

/** Builds the save body. Ids the editor cannot see are kept (R-3): the catalogue may be partial, the tablet ignores
 *  unknown ids and the server bounds the list sizes. The catalogue argument is kept for call-site stability. */
export function toBody(s: EditorState, _catalog?: LayoutCatalog): PosLayoutInput {
  const body: PosLayoutInput = { name: s.name.trim(), config: cloneConfig(s.config) }
  if (s.layoutId !== null && s.version !== null) body.version = s.version
  if (s.layoutId === null && s.isDefault) body.isDefault = true
  return body
}

export type SaveResult =
  | { kind: 'ok'; layout: PosLayout }
  | { kind: 'invalid'; message: string }
  | { kind: 'stale' }
  | { kind: 'error'; message: string }

export type LayoutApi = Pick<Api, 'createPosLayout' | 'updatePosLayout' | 'deletePosLayout' | 'assignPosLayout'>

const errorMessage = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'Gagal menyimpan tata letak.')

export async function saveLayout(api: LayoutApi, s: EditorState, catalog?: LayoutCatalog): Promise<SaveResult> {
  const body = toBody(s, catalog)
  try {
    const layout = s.layoutId === null ? await api.createPosLayout(body) : await api.updatePosLayout(s.layoutId, body)
    return { kind: 'ok', layout }
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 409 && e.message === STALE_LAYOUT_COPY) return { kind: 'stale' }
      if (e.status === 409 || e.status === 422) return { kind: 'invalid', message: e.message }
    }
    return { kind: 'error', message: errorMessage(e) }
  }
}

/** True when no Standar is saved yet, so it shows as a virtual entry.
 *  Twin: apps/backoffice/src/screens/settings/struk/receiptTemplates.ts needsVirtualStandar. */
export const needsVirtualStandar = (layouts: readonly PosLayout[]): boolean => !layouts.some((l) => l.isDefault)

/** Outlets that use the virtual Standar: those no listed layout claims.
 *  Twin: apps/backoffice/src/screens/settings/struk/receiptTemplates.ts standarOutletIds. */
export function standarOutletIds(layouts: readonly PosLayout[], outletIds: readonly string[]): string[] {
  const claimed = new Set(layouts.flatMap((l) => l.outletIds))
  return outletIds.filter((id) => !claimed.has(id))
}

export const inUseLayoutCopy = (n: number): string => `Tata letak masih dipakai di ${n} outlet. Pindahkan outletnya dulu.`

/** outletId -> name of the layout it uses; an outlet no layout claims uses the saved default (renamed or not), else Standar. */
export function outletLayoutNames(layouts: readonly PosLayout[], outlets: readonly Outlet[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const l of layouts) for (const id of l.outletIds) if (!names.has(id)) names.set(id, l.name)
  const fallback = layouts.find((l) => l.isDefault)?.name ?? STANDAR_NAME
  return new Map(outlets.map((o) => [o.id, names.get(o.id) ?? fallback]))
}
