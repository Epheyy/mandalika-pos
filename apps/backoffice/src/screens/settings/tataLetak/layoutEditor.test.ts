import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Category, type Outlet, type PosLayout, type Product } from '@mandalika/api'
import {
  CATEGORY_ORDER_NOTE,
  QUICK_BUTTONS_MAX,
  STALE_LAYOUT_COPY,
  STANDAR_CONFIG,
  editorReducer,
  inUseLayoutCopy,
  needsVirtualStandar,
  orderedCategories,
  outletLayoutNames,
  quickCounter,
  saveLayout,
  standarOutletIds,
  toBody,
  type EditorState,
  type LayoutApi,
  type LayoutCatalog,
} from './layoutEditor'

type Action = Parameters<typeof editorReducer>[1]

const virtual = (): EditorState => editorReducer({} as EditorState, { type: 'loadVirtualStandar' })
const run = (s: EditorState, ...actions: Action[]) => actions.reduce(editorReducer, s)

const cat = (id: string) => ({ id, name: id }) as unknown as Category
const prod = (id: string, variantIds: string[] = [], isActive = true) =>
  ({ id, name: id, isActive, variants: variantIds.map((v) => ({ id: v, size: v, isActive: true })) }) as unknown as Product
const catalog: LayoutCatalog = { categories: [cat('c1')], products: [prod('p1', ['v1'])] }

const layout = (over: Partial<PosLayout>): PosLayout => ({
  id: 'l1',
  name: 'Ramai',
  config: { ...STANDAR_CONFIG },
  isDefault: false,
  version: 3,
  outletIds: [],
  updatedAt: '2026-12-05T00:00:00Z',
  ...over,
})

describe('layoutEditor', () => {
  it('virtual Standar starts clean with the Standar defaults', () => {
    const s = virtual()
    expect(s).toMatchObject({ name: 'Standar', isDefault: true, layoutId: null, version: null, dirty: false })
    expect(s.config).toEqual({
      fontSize: 'md', gridCols: 4, showPrice: true, showStock: true, showVariants: false,
      categoryOrder: [], hiddenCategoryIds: [], productOrder: [], quickButtons: [],
    })
  })

  it('load, newLayout and duplicate set the right identity; load/new reset dirty', () => {
    const l = layout({ config: { ...STANDAR_CONFIG, gridCols: 6, productOrder: ['p1'] } })
    const loaded = editorReducer(run(virtual(), { type: 'setGridCols', value: 2 }), { type: 'load', layout: l })
    expect(loaded).toMatchObject({ layoutId: 'l1', name: 'Ramai', version: 3, isDefault: false, dirty: false })
    expect(loaded.config.gridCols).toBe(6)
    const copy = editorReducer(loaded, { type: 'duplicate', name: 'Ramai 2' })
    expect(copy).toMatchObject({ layoutId: null, version: null, isDefault: false, name: 'Ramai 2', dirty: true })
    expect(copy.config.productOrder).toEqual(['p1'])
    const fresh = editorReducer(copy, { type: 'newLayout', name: 'Baru' })
    expect(fresh).toMatchObject({ layoutId: null, isDefault: false, name: 'Baru', dirty: false })
    expect(fresh.config).toEqual(STANDAR_CONFIG)
  })

  it('every mutating action marks dirty without touching the input state', () => {
    const s = virtual()
    const actions: Action[] = [
      { type: 'rename', name: 'X' }, { type: 'setFontSize', value: 'lg' }, { type: 'setGridCols', value: 3 },
      { type: 'setShow', field: 'showStock', value: false }, { type: 'setCategoryOrder', ids: ['c1'] },
      { type: 'toggleHidden', id: 'c1' }, { type: 'addProduct', id: 'p1' }, { type: 'addQuickButton', variantId: 'v1' },
    ]
    for (const a of actions) expect(editorReducer(s, a).dirty).toBe(true)
    expect(s.dirty).toBe(false)
    expect(s.config).toEqual(STANDAR_CONFIG)
  })

  it('quick buttons cap at 24 and refuse duplicates', () => {
    let s = virtual()
    for (let i = 0; i < 25; i++) s = editorReducer(s, { type: 'addQuickButton', variantId: `v${i}` })
    expect(s.config.quickButtons).toHaveLength(QUICK_BUTTONS_MAX)
    const again = editorReducer(s, { type: 'addQuickButton', variantId: 'v3' })
    expect(again.config.quickButtons).toEqual(s.config.quickButtons)
    expect(quickCounter(24)).toBe('24/24')
  })

  it('removeQuickButton and removeProduct drop the entry; addProduct refuses duplicates', () => {
    const s = run(
      virtual(),
      { type: 'addQuickButton', variantId: 'a' }, { type: 'addQuickButton', variantId: 'b' },
      { type: 'addProduct', id: 'p1' }, { type: 'addProduct', id: 'p1' },
    )
    expect(s.config.productOrder).toEqual(['p1'])
    const t = run(s, { type: 'removeQuickButton', variantId: 'a' }, { type: 'removeProduct', id: 'p1' })
    expect(t.config.quickButtons).toEqual([{ variantId: 'b' }])
    expect(t.config.productOrder).toEqual([])
  })

  it('moveQuickButton and moveProduct reorder', () => {
    const q = run(virtual(), ...['a', 'b', 'c'].map((variantId): Action => ({ type: 'addQuickButton', variantId })), { type: 'moveQuickButton', from: 0, to: 2 })
    expect(q.config.quickButtons.map((b) => b.variantId)).toEqual(['b', 'c', 'a'])
    const p = run(virtual(), ...['a', 'b', 'c'].map((id): Action => ({ type: 'addProduct', id })), { type: 'moveProduct', from: 0, to: 2 })
    expect(p.config.productOrder).toEqual(['b', 'c', 'a'])
    expect(editorReducer(p, { type: 'moveProduct', from: 9, to: 0 }).config.productOrder).toEqual(['b', 'c', 'a'])
  })

  it('toggleHidden toggles: twice gives the original', () => {
    const s = run(virtual(), { type: 'toggleHidden', id: 'c1' })
    expect(s.config.hiddenCategoryIds).toEqual(['c1'])
    expect(run(s, { type: 'toggleHidden', id: 'c1' }).config.hiddenCategoryIds).toEqual([])
  })

  it('orderedCategories lists ordered ids first, then input order, ignoring unknown ids', () => {
    const cats = [cat('a'), cat('b'), cat('c')]
    expect(orderedCategories(cats, ['c', 'zzz', 'a']).map((c) => c.id)).toEqual(['c', 'a', 'b'])
    expect(orderedCategories(cats, []).map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('toBody never drops ids it cannot see (R-3) and keeps the order', () => {
    const s = run(
      virtual(),
      { type: 'setCategoryOrder', ids: ['c1', 'gone'] },
      { type: 'addProduct', id: 'gone' }, { type: 'addProduct', id: 'p1' },
      { type: 'addQuickButton', variantId: 'vGone' }, { type: 'addQuickButton', variantId: 'v1' },
      { type: 'toggleHidden', id: 'gone' },
    )
    const body = toBody(s, catalog)
    expect(body.config.categoryOrder).toEqual(['c1', 'gone'])
    expect(body.config.productOrder).toEqual(['gone', 'p1'])
    expect(body.config.quickButtons).toEqual([{ variantId: 'vGone' }, { variantId: 'v1' }])
    expect(body.config.hiddenCategoryIds).toEqual(['gone'])
  })

  it('toBody keeps paused products and variants', () => {
    const paused: LayoutCatalog = { categories: [], products: [prod('pPaused', ['vPaused'], false)] }
    const s = run(virtual(), { type: 'addProduct', id: 'pPaused' }, { type: 'addQuickButton', variantId: 'vPaused' })
    const body = toBody(s, paused)
    expect(body.config.productOrder).toEqual(['pPaused'])
    expect(body.config.quickButtons).toEqual([{ variantId: 'vPaused' }])
  })

  it('toBody trims the name, sends isDefault only for an unsaved Standar and version only for a stored layout', () => {
    const v = toBody(run(virtual(), { type: 'rename', name: '  Standar  ' }), catalog)
    expect(v.name).toBe('Standar')
    expect(v.isDefault).toBe(true)
    expect(v.version).toBeUndefined()
    const stored = toBody(editorReducer(virtual(), { type: 'load', layout: layout({ isDefault: true }) }), catalog)
    expect(stored.version).toBe(3)
    expect(stored.isDefault).toBeUndefined()
    const fresh = toBody(editorReducer(virtual(), { type: 'newLayout', name: 'N' }), catalog)
    expect(fresh.isDefault).toBeUndefined()
    expect(fresh.version).toBeUndefined()
  })

  describe('saveLayout', () => {
    const fakeApi = (over: Partial<LayoutApi> = {}): LayoutApi => ({
      createPosLayout: vi.fn().mockResolvedValue(layout({})),
      updatePosLayout: vi.fn().mockResolvedValue(layout({})),
      deletePosLayout: vi.fn(),
      assignPosLayout: vi.fn(),
      ...over,
    })

    it('creates for an unsaved layout and updates by id otherwise', async () => {
      const api = fakeApi()
      const created = await saveLayout(api, virtual(), catalog)
      expect(created.kind).toBe('ok')
      expect(api.createPosLayout).toHaveBeenCalledOnce()
      const stored = editorReducer(virtual(), { type: 'load', layout: layout({}) })
      await saveLayout(api, stored, catalog)
      expect(api.updatePosLayout).toHaveBeenCalledWith('l1', toBody(stored, catalog))
    })

    it('maps a stale 409 to stale', async () => {
      const api = fakeApi({ updatePosLayout: vi.fn().mockRejectedValue(new ApiError(409, STALE_LAYOUT_COPY)) })
      const stored = editorReducer(virtual(), { type: 'load', layout: layout({}) })
      expect(await saveLayout(api, stored, catalog)).toEqual({ kind: 'stale' })
    })

    it('maps other 409 and 422 to invalid with the server message', async () => {
      const a = fakeApi({ createPosLayout: vi.fn().mockRejectedValue(new ApiError(422, 'Maksimal 24 tombol cepat.')) })
      expect(await saveLayout(a, virtual(), catalog)).toEqual({ kind: 'invalid', message: 'Maksimal 24 tombol cepat.' })
      const b = fakeApi({ createPosLayout: vi.fn().mockRejectedValue(new ApiError(409, 'Nama sudah dipakai.')) })
      expect(await saveLayout(b, virtual(), catalog)).toEqual({ kind: 'invalid', message: 'Nama sudah dipakai.' })
    })

    it('maps anything else to error', async () => {
      const a = fakeApi({ createPosLayout: vi.fn().mockRejectedValue(new Error('boom')) })
      expect(await saveLayout(a, virtual(), catalog)).toEqual({ kind: 'error', message: 'boom' })
      const b = fakeApi({ createPosLayout: vi.fn().mockRejectedValue(new ApiError(500, 'server')) })
      expect(await saveLayout(b, virtual(), catalog)).toEqual({ kind: 'error', message: 'server' })
    })
  })

  it('needsVirtualStandar and standarOutletIds follow the saved default and claims', () => {
    expect(needsVirtualStandar([layout({})])).toBe(true)
    expect(needsVirtualStandar([layout({ isDefault: true })])).toBe(false)
    expect(standarOutletIds([layout({ outletIds: ['o1'] })], ['o1', 'o2'])).toEqual(['o2'])
  })

  it('outletLayoutNames maps each outlet to its layout, unclaimed to Standar', () => {
    const outlets = ['o1', 'o2', 'o3'].map((id) => ({ id, name: id }) as unknown as Outlet)
    const withDefault = outletLayoutNames(
      [layout({ id: 'a', name: 'Ramai', outletIds: ['o1'] }), layout({ id: 'b', name: 'Standar', isDefault: true, outletIds: ['o2'] })],
      outlets,
    )
    expect([...withDefault]).toEqual([['o1', 'Ramai'], ['o2', 'Standar'], ['o3', 'Standar']])
    const noDefault = outletLayoutNames([layout({ name: 'Ramai', outletIds: ['o1'] })], outlets)
    expect(noDefault.get('o2')).toBe('Standar')
    expect(noDefault.get('o3')).toBe('Standar')
  })

  it('outletLayoutNames labels unclaimed outlets with a renamed saved default', () => {
    const outlets = ['o1', 'o2'].map((id) => ({ id, name: id }) as unknown as Outlet)
    const names = outletLayoutNames(
      [layout({ id: 'a', name: 'Ramai', outletIds: ['o1'] }), layout({ id: 'b', name: 'Utama', isDefault: true, outletIds: [] })],
      outlets,
    )
    expect(names.get('o2')).toBe('Utama')
    expect(names.get('o1')).toBe('Ramai')
  })

  it('exposes the fixed copy', () => {
    expect(inUseLayoutCopy(2)).toBe('Tata letak masih dipakai di 2 outlet. Pindahkan outletnya dulu.')
    expect(CATEGORY_ORDER_NOTE).toContain('Produk › Kategori')
  })
})
