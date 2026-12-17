import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Category, Outlet, PosLayout, Product } from '@mandalika/api'
import { CATEGORY_ORDER_NOTE, catalogMatches, STANDAR_CONFIG, VIRTUAL_STANDAR_KEY, editorReducer, type EditorState } from './layoutEditor'
import { TataLetakView, moveCategoryOrder, type TataLetakViewProps } from './TataLetakView'
import { pickableSizes } from './QuickButtonPicker'
import { previewCatalog } from './previewCatalog'

const virtual = (): EditorState => editorReducer({} as EditorState, { type: 'loadVirtualStandar' })
const withQuick = (n: number): EditorState => {
  const s = virtual()
  return { ...s, config: { ...s.config, quickButtons: Array.from({ length: n }, (_, i) => ({ variantId: `v${i}` })) } }
}

const product = (id: string, name: string, sizes: Array<{ size: string; active?: boolean }>): Product =>
  ({
    id,
    name,
    isActive: true,
    variants: sizes.map((s) => ({ id: `v-${id}-${s.size}`, size: s.size, ...(s.active === false ? { isActive: false } : {}) })),
  }) as unknown as Product
const outlet = (id: string, name: string) => ({ id, name }) as unknown as Outlet
const layout = (over: Partial<PosLayout>): PosLayout =>
  ({ id: 'l1', name: 'Ramai', config: { ...STANDAR_CONFIG }, isDefault: false, version: 1, outletIds: [], updatedAt: '', ...over }) as PosLayout

const noop = () => {}
const quickAdd = (html: string): string => /<button[^>]*data-testid="quick-add"[^>]*>/.exec(html)?.[0] ?? ''
const view = (over: Partial<TataLetakViewProps> = {}): string =>
  renderToStaticMarkup(
    <TataLetakView
      state={virtual()}
      dispatch={noop}
      layouts={[]}
      outlets={[]}
      catalog={{ categories: [] as Category[], products: [] }}
      showVirtualStandar
      selectedKey={VIRTUAL_STANDAR_KEY}
      usedBy={0}
      notice={null}
      saving={false}
      productSearch=""
      onProductSearch={noop}
      pickedProductId=""
      pickedVariantId=""
      onPickProduct={noop}
      onPickVariant={noop}
      onSelect={noop}
      onNew={noop}
      onDuplicate={noop}
      onRename={noop}
      onDelete={noop}
      onAssign={noop}
      onSave={noop}
      onReload={noop}
      {...over}
    />,
  )

describe('TataLetakView', () => {
  it('shows the quick-button counter and blocks the 25th', () => {
    const p = product('p1', 'Kopi', [{ size: 'M' }])
    const html = view({ state: withQuick(24), catalog: { categories: [], products: [p] }, pickedProductId: 'p1', pickedVariantId: 'v-p1-M' })
    expect(html).toContain('24/24')
    expect(quickAdd(html)).toMatch(/\sdisabled(=|\s|>)/)
  })

  it('enables the picker Tambah with room and a size picked', () => {
    const p = product('p1', 'Kopi', [{ size: 'M' }])
    const html = view({ state: withQuick(3), catalog: { categories: [], products: [p] }, pickedProductId: 'p1', pickedVariantId: 'v-p1-M' })
    expect(quickAdd(html)).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  it('explains the category order once', () => {
    const html = view()
    expect(html.split(CATEGORY_ORDER_NOTE).length - 1).toBe(1)
  })

  it('Standar cannot be deleted', () => {
    expect(view()).toMatch(/<button[^>]*disabled[^>]*>Hapus<\/button>/)
  })

  it('offers only Sedang and Besar', () => {
    const html = view()
    expect(html).toContain('Sedang')
    expect(html).toContain('Besar')
    expect(html).not.toContain('Kecil')
  })

  it('shows which layout each outlet uses', () => {
    const html = view({
      layouts: [layout({ outletIds: ['o1'] })],
      outlets: [outlet('o1', 'BSD'), outlet('o2', 'LWB')],
    })
    expect(html).toContain('Memakai: Ramai')
    expect(html).toContain('Memakai: Standar')
  })

  it('picker offers only live sizes', () => {
    const p = product('p1', 'Kopi', [{ size: 'M' }, { size: 'L', active: false }])
    expect(pickableSizes(p).map((v) => v.size)).toEqual(['M'])
    const html = view({ catalog: { categories: [], products: [p] }, pickedProductId: 'p1' })
    expect(html).toContain('value="v-p1-M"')
    expect(html).not.toContain('value="v-p1-L"')
  })

  it('shows a quick button whose product is not in the catalogue, kept and removable', () => {
    const s = withQuick(1)
    const html = view({ state: s })
    expect(html).toContain('Produk tidak ditemukan')
    expect(html).toContain('tetap tersimpan')
    expect(html).toContain('Hapus tombol cepat')
  })

  it('tags paused products in the quick list', () => {
    const p = { ...product('p1', 'Kopi', [{ size: 'M' }]), isActive: false } as Product
    const s = { ...virtual(), config: { ...STANDAR_CONFIG, quickButtons: [{ variantId: 'v-p1-M' }] } }
    const html = view({ state: s, catalog: { categories: [], products: [p] } })
    expect(html).toContain('Kopi · M')
    expect(html).toContain('Nonaktif')
  })

  it('hides the single-unit size in quick rows, remove names and the picker', () => {
    const p = product('p9', 'Croissant Butter', [{ size: 'Satuan' }])
    const s = { ...virtual(), config: { ...STANDAR_CONFIG, quickButtons: [{ variantId: 'v-p9-Satuan' }] } }
    const html = view({ state: s, catalog: { categories: [], products: [p] }, pickedProductId: 'p9' })
    expect(html).toContain('Croissant Butter')
    expect(html).toContain('aria-label="Hapus tombol cepat Croissant Butter"')
    expect(html).not.toContain('Satuan</')
    expect(html).not.toContain('Croissant Butter ·')
    expect(html).not.toContain('Croissant Butter Satuan')
    expect(html).toContain('>Satu ukuran</option>')
  })

  it('captions the category hide switches', () => {
    const html = view({ catalog: { categories: [{ id: 'c1', name: 'Roti' } as Category], products: [] } })
    expect(html).toContain('>Sembunyikan</p>')
    expect(html).toContain('Sembunyikan Roti')
  })

  it('keeps saved category ids the catalogue cannot show when one is dragged', () => {
    expect(moveCategoryOrder(['a', 'b', 'c'], 0, 2, ['a', 'ghost', 'b'])).toEqual(['b', 'c', 'a', 'ghost'])
  })

  it('names each quick-row remove button after its product and size', () => {
    const p = product('p1', 'Kopi', [{ size: 'M' }, { size: 'L' }])
    const s = { ...virtual(), config: { ...STANDAR_CONFIG, quickButtons: [{ variantId: 'v-p1-M' }, { variantId: 'v-p1-L' }] } }
    const html = view({ state: s, catalog: { categories: [], products: [p] } })
    expect(html).toContain('aria-label="Hapus tombol cepat Kopi M"')
    expect(html).toContain('aria-label="Hapus tombol cepat Kopi L"')
  })

  describe('reset category order', () => {
    const RESET = 'Kembalikan ke urutan Produk › Kategori'
    const withOrder = (ids: string[]): EditorState => {
      const s = virtual()
      return { ...s, config: { ...s.config, categoryOrder: ids } }
    }
    const cats = [{ id: 'c1', name: 'Extrait' }, { id: 'c2', name: 'Parfum' }] as Category[]
    // The view is a plain function component: call it and walk the element tree for the Button.
    const findButton = (node: unknown, text: string): { onClick: () => void } | null => {
      if (!node || typeof node !== 'object') return null
      const el = node as { props?: { children?: unknown; onClick?: () => void } }
      if (Array.isArray(node)) {
        for (const n of node) { const f = findButton(n, text); if (f) return f }
        return null
      }
      const kids = el.props?.children
      if (kids === text && el.props?.onClick) return { onClick: el.props.onClick }
      return findButton(kids, text)
    }

    it('is hidden while no order is saved', () => {
      expect(view({ catalog: { categories: cats, products: [] } })).not.toContain(RESET)
    })

    it('shows once an order is saved and dispatches an empty categoryOrder', () => {
      const dispatched: unknown[] = []
      const props = { state: withOrder(['c2', 'c1']), catalog: { categories: cats, products: [] }, dispatch: (a: unknown) => dispatched.push(a) }
      expect(view(props as Partial<TataLetakViewProps>)).toContain(RESET)
      const tree = (TataLetakView as unknown as (p: TataLetakViewProps) => unknown)({
        state: props.state, dispatch: props.dispatch, layouts: [], outlets: [], catalog: props.catalog, showVirtualStandar: true,
        selectedKey: VIRTUAL_STANDAR_KEY, usedBy: 0, notice: null, saving: false, productSearch: '', onProductSearch: noop,
        pickedProductId: '', pickedVariantId: '', onPickProduct: noop, onPickVariant: noop, onSelect: noop, onNew: noop,
        onDuplicate: noop, onRename: noop, onDelete: noop, onAssign: noop, onSave: noop, onReload: noop,
      } as TataLetakViewProps)
      const btn = findButton(tree, RESET)
      expect(btn).not.toBeNull()
      btn!.onClick()
      expect(dispatched).toEqual([{ type: 'setCategoryOrder', ids: [] }])
    })

    it('the reducer keeps hidden categories when the order is cleared', () => {
      const s = withOrder(['c2', 'c1'])
      const hidden = { ...s, config: { ...s.config, hiddenCategoryIds: ['c1'] } }
      const next = editorReducer(hidden, { type: 'setCategoryOrder', ids: [] })
      expect(next.config.categoryOrder).toEqual([])
      expect(next.config.hiddenCategoryIds).toEqual(['c1'])
    })
  })
})

describe('cashier catalog preview', () => {
  const perfume = product('a', 'Aurora', [{ size: 'S' }, { size: 'M', active: false }])
  const mist = product('b', 'Melati', [{ size: 'M' }])
  const catalog = {
    products: [perfume, mist, { ...mist, id: 'c', isActive: false }, { ...mist, id: 'd', sellable: false }],
    categories: ['a', 'b', 'c'].map(id => ({ id }) as Category),
  }
  it('hides tabs independently of product visibility and applies saved priorities', () => {
    const config = { ...STANDAR_CONFIG, categoryOrder: ['c'], hiddenCategoryIds: ['b'], productOrder: ['b'] }
    const { categories, products } = previewCatalog({ catalog, config })
    expect(categories.map(c => c.id)).toEqual(['c', 'a'])
    expect(products.map(t => t.product.id)).toEqual(['b', 'a'])
    expect(products[1]?.variants.map(v => v.size)).toEqual(['S'])
  })
  it('shows active quick variants in order and skips stale references', () => {
    const quickButtons = ['v-b-M', 'v-a-M', 'v-a-S', 'gone'].map(variantId => ({ variantId }))
    const { quick } = previewCatalog({ config: { ...STANDAR_CONFIG, quickButtons }, catalog })
    expect(quick.map(t => t.variants[0]?.id)).toEqual(['v-b-M', 'v-a-S'])
    expect(quickAdd(view({ catalog, pickedProductId: 'a', pickedVariantId: 'v-a-M' }))).toContain('disabled')
  })
  it('matches both names and variant SKUs with mixed case and surrounding spaces', () => {
    const item = { ...mist, variants: mist.variants.map(v => ({ ...v, sku: 'MLT-001' })) }
    expect(catalogMatches(item, ' MELati ')).toBe(true)
    expect(catalogMatches(item, 'mlt-00')).toBe(true)
    expect(catalogMatches(item, 'MLT-002')).toBe(false)
  })
})
