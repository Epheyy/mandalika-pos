import { variantLabel } from '@mandalika/types'
import type { components } from '@mandalika/api'
import { formatRupiah } from './pricing'
import { PRODUCT_GRID_COLS } from '../components/Skeleton'
import { STOCK_DOT_CLASS, STOCK_TEXT_CLASS, stockLabel, stockTone } from './stockTone'
import type { LayoutGridCols, QuickItem } from './posLayout'

type Product = components['schemas']['Product']

interface QuickButtonGridProps {
  items: QuickItem[]
  gridCols: LayoutGridCols
  showPrice: boolean
  showStock: boolean
  onTap: (product: Product, size: string) => void
}

/** The Cepat tab: one tile per quick button (a product + size), tapping adds one unit of that size. */
export function QuickButtonGrid({ items, gridCols, showPrice, showStock, onTap }: QuickButtonGridProps) {
  return (
    <div className={`grid ${PRODUCT_GRID_COLS[gridCols] ?? PRODUCT_GRID_COLS[4]} gap-2`}>
      {items.map(({ key, product, size }) => {
        const variant = product.variants.find((v) => v.size === size)
        const stock = variant?.stock ?? 0
        const tone = stockTone(stock)
        const label = variantLabel(size)
        return (
          <button
            key={key}
            type="button"
            data-quick-key={key}
            onClick={() => onTap(product, size)}
            className="surface-card press-tile flex min-h-[96px] touch-manipulation select-none flex-col gap-1 rounded-control p-3 text-left"
          >
            <span className="line-clamp-2 text-base font-semibold leading-snug text-ink-900">{product.name}</span>
            {label && <span className="text-base text-ink-700">{label}</span>}
            <span className="mt-auto space-y-1">
              {showPrice && variant && <span className="tnum block text-base font-bold text-ink-900">{formatRupiah(variant.price)}</span>}
              {(showStock || stock <= 0) && (
                <span className={`flex items-center gap-1.5 text-base font-semibold ${STOCK_TEXT_CLASS[tone]}`}>
                  <span aria-hidden="true" className={`h-2 w-2 flex-shrink-0 rounded-full ${STOCK_DOT_CLASS[tone]}`} />
                  {stockLabel(stock)}
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
