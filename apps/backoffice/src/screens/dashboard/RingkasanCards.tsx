import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react'
import type { Product } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { formatCount } from '../../lib/countLabel'
import { Link } from '../../lib/router/Link'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { MessageStrip } from '../../ui/MessageStrip'
import { RankedList } from './components'
import { lowStock, type PromoUsage } from './metrics'

/** Stok produk shows this many rows; the footer counts the rest (the card grows with the page, no inner scroll). */
const LOW_STOCK_ROWS = 12

export const CARD_TITLE = 'text-base font-semibold tracking-tight text-ink-900'
const LINK_CLASS =
  'inline-flex min-h-6 max-lg:min-h-11 items-center gap-0.5 rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'

/** A card's top-right link ("Lihat transaksi >"). */
export function CardLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={LINK_CLASS}>
      {children}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  )
}

/**
 * Stok produk: everyone who can open Ringkasan sees it. Only the link to Inventori follows that tab's permission.
 * `products` is undefined while the list has never loaded; `error` means the last refresh failed.
 */
export function StockCard({ canOpenInventory, products, loading, error }: {
  canOpenInventory: boolean
  products: Product[] | undefined
  loading: boolean
  error: boolean
}) {
  const stock = products ? lowStock(products) : []
  const outCount = stock.filter((s) => s.stock <= 0).length
  const lowCount = stock.length - outCount
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className={CARD_TITLE}>Stok produk</h2>
          {/* Not filtered by the period: the stock of this moment. */}
          <p className="text-xs text-ink-500">Kondisi saat ini</p>
        </div>
        {canOpenInventory && <CardLink to="#/inventori/stok">Inventori</CardLink>}
      </div>
      <div className="mt-3">
        {error && products && (
          <MessageStrip tone="warning" className="mb-3">Pembaruan stok gagal; data terakhir ditampilkan.</MessageStrip>
        )}
        {loading ? <p className="text-sm text-ink-500">Memuat stok…</p> : !products ? (
          <p className="text-sm text-ink-500">Stok belum dapat dimuat.</p>
        ) : stock.length === 0 ? (
          <p className="flex items-center gap-2 py-4 text-sm text-ink-700">
            <CircleCheck className="h-5 w-5 text-ok" aria-hidden="true" />
            Semua stok aman
          </p>
        ) : (
          <>
            <p className="flex items-center gap-2 text-sm font-bold text-ink-900">
              <TriangleAlert className="h-4 w-4 text-warn" aria-hidden="true" />
              {outCount} habis · {lowCount} menipis
            </p>
            <div className="mt-2 divide-y divide-paper-2">
              {stock.slice(0, LOW_STOCK_ROWS).map((s) => (
                <div key={s.name} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="text-ink-700 wrap-anywhere min-w-0">{s.name}</span>
                  {s.stock <= 0 ? <Badge tone="danger">Habis</Badge> : <Badge tone="warning">Sisa {s.stock}</Badge>}
                </div>
              ))}
              {stock.length > LOW_STOCK_ROWS && (
                <p className="py-2.5 text-xs font-bold text-ink-700">dan {stock.length - LOW_STOCK_ROWS} lainnya{canOpenInventory ? ', lihat di Inventori' : ''}</p>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

/**
 * Promosi: everyone who can open Ringkasan sees it. Usage and value come from the orders, so they show even when the
 * promotion list failed to load (`error`; then every discount label on the orders is counted, manual ones included).
 * While the list is still loading (`loading`) there are no numbers yet. Only the link to Daftar promosi follows the
 * promotions permission.
 */
export function PromoCard({ canOpenPromotions, promo, error, loading, refreshFailed = false }: {
  canOpenPromotions: boolean
  promo: PromoUsage
  /** The promotion list never loaded: the numbers count every discount label on the orders. */
  error: boolean
  loading: boolean
  /** A refresh failed but an earlier list is still used. */
  refreshFailed?: boolean
}) {
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className={CARD_TITLE}>Promosi</h2>
        {canOpenPromotions && <CardLink to="#/promosi/daftar">Daftar promosi</CardLink>}
      </div>
      {error && <MessageStrip tone="warning" className="mb-3">Daftar promosi gagal dimuat. Angka di bawah mencakup semua diskon, termasuk manual dan kode.</MessageStrip>}
      {!error && refreshFailed && <MessageStrip tone="warning" className="mb-3">Daftar nama promosi belum dapat diperbarui.</MessageStrip>}
      {loading ? <p className="text-sm text-ink-500">Memuat promosi…</p> : <>
      <div className="flex flex-wrap gap-1 items-start justify-between mb-3">
        <div>
          <p className="text-xs text-ink-500 font-bold">Penggunaan</p>
          <p className="text-lg font-semibold text-ink-900">{formatCount(promo.totalCount)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-ink-500 font-bold">Nilai promosi</p>
          <p className="text-lg font-semibold text-ink-900">{BRAND.currency.format(promo.totalAmount)}</p>
        </div>
      </div>
      <RankedList
        rows={promo.rows.map((r) => ({
          name: r.name,
          right: <span className={r.count === 0 ? 'text-ink-500' : ''}>{r.count}</span>,
        }))}
        empty="Belum ada promosi"
      />
      </>}
    </Card>
  )
}
