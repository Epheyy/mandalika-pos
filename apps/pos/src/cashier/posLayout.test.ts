import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import {
  QUICK_TAB_ID, STANDAR_LAYOUT, effectiveLayout, fontPx, initialTab, nextAppliedLayout,
  orderCategories, orderProducts, viewTabFor, visibleQuickItems,
} from './posLayout'

type SyncPosLayout = components['schemas']['SyncPosLayout']
type Product = components['schemas']['Product']

function layout(over: Partial<SyncPosLayout> = {}): SyncPosLayout {
  return {
    id: 'L1', name: 'Ramai', version: 1, fontSize: 'lg', gridCols: 6,
    showPrice: false, showStock: false, showVariants: true,
    categoryOrder: [], hiddenCategoryIds: [], productOrder: [], quickButtons: [], ...over,
  }
}

function product(id: string, sizes: string[], over: Record<string, unknown> = {}): Product {
  return {
    id, isActive: true,
    variants: sizes.map((size) => ({ id: `${id}-${size}`, size, stock: 5 })),
    ...over,
  } as unknown as Product
}

describe('effectiveLayout', () => {
  it('is Standar when the layout is absent', () => {
    expect(effectiveLayout(undefined)).toEqual(STANDAR_LAYOUT)
    expect(STANDAR_LAYOUT).toMatchObject({
      name: 'Standar', fontSize: 'md', gridCols: 4, showPrice: true, showStock: true, showVariants: false,
      categoryOrder: [], productOrder: [], quickButtons: [],
    })
    expect(STANDAR_LAYOUT.hiddenCategoryIds.size).toBe(0)
  })

  it('falls back per field', () => {
    const bad = { ...layout({ showStock: false }), fontSize: 'sm', gridCols: 5, showPrice: 'yes', categoryOrder: 'x' } as unknown as SyncPosLayout
    const e = effectiveLayout(bad)
    expect(e.fontSize).toBe('md')
    expect(e.gridCols).toBe(4)
    expect(e.showPrice).toBe(true)
    expect(e.categoryOrder).toEqual([])
    expect(e.name).toBe('Ramai')
    expect(e.showStock).toBe(false)
    expect(e.showVariants).toBe(true)
  })

  it('keeps valid values and falls back to Standar for a blank name', () => {
    const e = effectiveLayout(layout({ name: '  ', hiddenCategoryIds: ['c1'] }))
    expect(e.name).toBe('Standar')
    expect(e.fontSize).toBe('lg')
    expect(e.gridCols).toBe(6)
    expect(e.hiddenCategoryIds.has('c1')).toBe(true)
  })
})

describe('fontPx', () => {
  it('maps sizes', () => {
    expect(fontPx('md')).toBe(16)
    expect(fontPx('lg')).toBe(18)
  })
})

describe('orderProducts / orderCategories', () => {
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
  it('puts listed first, ignores unknown, keeps the rest in input order', () => {
    const ps = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
    expect(ids(orderProducts(ps, ['c', 'zz', 'a']))).toEqual(['c', 'a', 'b', 'd'])
    expect(ids(orderProducts(ps, []))).toEqual(['a', 'b', 'c', 'd'])
  })
  it('hides chips only and keeps unlisted in input order', () => {
    const cs = ['x', 'y', 'z'].map((id) => ({ id }))
    expect(ids(orderCategories(cs, ['z'], new Set(['y'])))).toEqual(['z', 'x'])
  })
})

describe('visibleQuickItems', () => {
  it('drops missing, inactive, size-less, inactive-variant and duplicate buttons', () => {
    const p3 = product('P3', [])
    p3.variants = [{ id: 'P3-L', size: 'L', stock: 1, isActive: false }] as unknown as Product['variants']
    const products = [product('P1', ['M', 'L']), product('P2', ['M'], { isActive: false }), p3]
    const buttons = ['P1|L', 'P2|M', 'P3|L', 'P1|S', 'P1|L', 'P9|M'].map((k) => {
      const [productId, size] = k.split('|')
      return { productId, size }
    })
    expect(visibleQuickItems(buttons, products).map((i) => i.key)).toEqual(['P1|L'])
  })
  it('keeps a sold-out size', () => {
    const p = product('P1', ['M'])
    p.variants = [{ id: 'v', size: 'M', stock: 0 }] as unknown as Product['variants']
    expect(visibleQuickItems([{ productId: 'P1', size: 'M' }], [p])).toHaveLength(1)
  })
})

describe('initialTab / viewTabFor', () => {
  it('opens Cepat only when there are quick items', () => {
    expect(initialTab(0)).toBeNull()
    expect(initialTab(3)).toBe(QUICK_TAB_ID)
  })
  it('shows Semua for Cepat while searching or favourites-only', () => {
    expect(viewTabFor(QUICK_TAB_ID, 'a', false)).toBeNull()
    expect(viewTabFor(QUICK_TAB_ID, '  ', false)).toBe(QUICK_TAB_ID)
    expect(viewTabFor(QUICK_TAB_ID, '', true)).toBeNull()
    expect(viewTabFor('cat1', 'a', false)).toBe('cat1')
    expect(viewTabFor(null, 'a', true)).toBeNull()
  })
})

describe('nextAppliedLayout', () => {
  it('returns the applied reference for same content in a new object', () => {
    const applied = layout()
    expect(nextAppliedLayout(applied, layout(), false)).toBe(applied)
    expect(nextAppliedLayout(applied, layout(), true)).toBe(applied)
  })
  it('holds changed content while the cart has items', () => {
    const applied = layout()
    expect(nextAppliedLayout(applied, layout({ gridCols: 2 }), false)).toBe(applied)
  })
  it('adopts changed content when the cart is empty', () => {
    const incoming = layout({ gridCols: 2 })
    expect(nextAppliedLayout(layout(), incoming, true)).toBe(incoming)
  })
  it('holds undefined applied against a present incoming with items', () => {
    expect(nextAppliedLayout(undefined, layout(), false)).toBeUndefined()
  })
  it('goes back to undefined when incoming is undefined and the cart is empty', () => {
    expect(nextAppliedLayout(layout(), undefined, true)).toBeUndefined()
  })
  it('does not throw on a non-object posLayout from a stored snapshot', () => {
    const bad = 'oops' as unknown as SyncPosLayout
    expect(() => nextAppliedLayout(bad, layout(), true)).not.toThrow()
    expect(nextAppliedLayout(bad, bad, false)).toBe(bad)
  })
})
