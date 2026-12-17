import type { PosLayoutConfig, Product, ProductVariant } from '@mandalika/api'
import { orderedCategories, type LayoutCatalog } from './layoutEditor'

export interface PreviewProps {
  config: PosLayoutConfig
  catalog: LayoutCatalog
}

export interface Tile {
  product: Product
  variants: ProductVariant[]
  quick?: boolean
}

/** A cross-outlet sample. The cashier hides category tabs, never the products under Semua. */
export function previewCatalog({ config, catalog }: PreviewProps) {
  const categories = orderedCategories(catalog.categories, config.categoryOrder)
    .filter(c => !config.hiddenCategoryIds.includes(c.id))
  const products: Tile[] = []
  const variants = new Map<string, Tile>()
  for (const product of orderedCategories(catalog.products, config.productOrder)) {
    if (product.isActive === false || product.sellable === false) continue
    const live = product.variants.filter(v => v.isActive !== false)
    if (!live.length) continue
    products.push({ product, variants: live })
    for (const v of live) if (v.id) variants.set(v.id, { product, variants: [v], quick: true })
  }
  const quick = config.quickButtons.flatMap(b => variants.get(b.variantId) ?? [])
  return { categories, products, quick }
}
