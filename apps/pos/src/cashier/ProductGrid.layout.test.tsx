import type { components } from '@mandalika/api'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductGrid } from './ProductGrid'
import { QUICK_TAB_ID, type QuickItem } from './posLayout'
import { PROMO_TAB_ID } from './promoProducts'

type Product = components['schemas']['Product']
type Category = components['schemas']['Category']

const variant = (size: string) => ({ size, price: 100000, stock: 5, isActive: true })
const p1 = { id: 'P1', name: 'Alpha Parfum', categoryId: 'catA', isActive: true, isFavourite: false, variants: [variant('M')] } as unknown as Product
const p2 = { id: 'P2', name: 'Beta Parfum', categoryId: 'catHidden', isActive: true, isFavourite: false, variants: [variant('M')] } as unknown as Product
const catA = { id: 'catA', name: 'Extrait' } as Category
const catHidden = { id: 'catHidden', name: 'Rahasia' } as Category
const quick: QuickItem[] = [{ key: 'P1|M', product: p1, size: 'M' }]

const noop = () => {}
const base = {
  products: [p1, p2], categories: [catA, catHidden], tabCategories: [catA], quickItems: quick,
  selectedCategoryId: null as string | null, searchQuery: '', showFavouritesOnly: false, gridCols: 4 as const,
  showPrice: true, showStock: true, showVariants: false, onProductTap: noop, onQuickTap: noop,
  onCategoryChange: noop, onToggleFavourites: noop, isLoading: false,
}
const html = (over: object = {}) => renderToStaticMarkup(createElement(ProductGrid, { ...base, ...over }))
const tab = (out: string, name: string) => out.match(new RegExp(`<button[^>]*role="tab"[^>]*>${name}</button>`))?.[0] ?? ''

describe('ProductGrid layout', () => {
  it('shows Cepat first and only the quick tiles when selected', () => {
    const out = html({ selectedCategoryId: QUICK_TAB_ID })
    const firstTab = out.match(/<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/)
    expect(firstTab?.[1]).toBe('Cepat')
    expect(tab(out, 'Cepat')).toContain('aria-selected="true"')
    expect(out).toContain('data-quick-key="P1|M"')
    expect(out).not.toContain('Beta Parfum')
  })

  it('no Cepat chip without visible quick buttons', () => {
    expect(html({ quickItems: [] })).not.toContain('>Cepat<')
  })

  it('selection on a vanished Cepat or hidden category reads as Semua', () => {
    for (const over of [{ selectedCategoryId: QUICK_TAB_ID, quickItems: [] }, { selectedCategoryId: 'catHidden' }]) {
      const out = html(over)
      expect(tab(out, 'Semua')).toContain('aria-selected="true"')
      expect(out).toContain('Alpha Parfum')
      expect(out).toContain('Beta Parfum')
    }
  })

  it('hidden category keeps its tiles and names', () => {
    const out = html()
    expect(out).not.toContain('>Rahasia</button>')
    expect(out).toContain('Beta Parfum')
    expect(out).toContain('>Rahasia</p>')
  })

  it('tiles are not draggable', () => {
    expect(html()).not.toContain('aria-roledescription="sortable"')
  })

  it('search on Cepat shows all matching products and keeps Cepat selected', () => {
    const searching = html({ selectedCategoryId: QUICK_TAB_ID, searchQuery: 'Beta Parfum' })
    expect(searching).toContain('Beta Parfum')
    expect(searching).not.toContain('data-quick-key')
    expect(tab(searching, 'Cepat')).toContain('aria-selected="true"')
    expect(html({ selectedCategoryId: QUICK_TAB_ID, searchQuery: '' })).toContain('data-quick-key="P1|M"')
  })

  // Guard (R-14): passes before the change; the Promo behaviour must survive it.
  it('Promo stays selected while promo products exist', () => {
    const out = html({ selectedCategoryId: PROMO_TAB_ID, promoProductIds: new Set(['P1']) })
    expect(tab(out, 'Promo')).toContain('aria-selected="true"')
    expect(out).toContain('Alpha Parfum')
    expect(out).not.toContain('Beta Parfum')
  })
})
