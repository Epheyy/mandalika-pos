import { useState, type ReactNode } from 'react'
import type { Product, ProductVariant } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ChevronDown, Edit2, Trash2, Package } from 'lucide-react'
import { Badge } from '../../ui/Badge'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { IconButton } from '../../ui/IconButton'
import { Switch } from '../../ui/Switch'
import { stockLevel, stockText } from './productsListState'

interface ProductsTableProps {
  rows: readonly Product[]
  catName: (cid: string) => string
  loading: boolean
  error?: string | null
  onRetry?: () => void
  /** The product open in the editor (row tint). */
  selectedId?: string | null
  onEdit: (p: Product) => void
  onDelete: (p: Product) => void
  /** View-only catalogue: no delete button (rows still open the editor). */
  catalogueLocked?: boolean
  /** True when filters narrow the list: the empty state then says so. */
  filtered?: boolean
  /** Matching products, shown after the list title once loaded. */
  titleCount?: number
  footer?: ReactNode
}

const STOCK_TONE = { out: 'danger', low: 'warning', ok: 'neutral' } as const
const noop = () => {}
/** Mock row height (BO1-14). */
const ROW_HEIGHT = 52
// BO1-15: the row switch is read-only (status changes in the editor), but it must not look disabled: keep it full colour.
const READ_ONLY_SWITCH = 'disabled:opacity-100! disabled:cursor-default!'
const ERP_LOCK_REASON = 'Produk dari ERP tidak bisa dihapus; nonaktifkan saja'
const SOURCE_TAG = 'whitespace-nowrap px-1.5! py-0.5! text-xs!'

/** A single-unit product carries the internal "Satuan" size: it shows as "Stok", never as a variant name. */
const stockBadgeLabel = (size: string): string => (variantLabel(size) ? `${variantLabel(size)}: ` : 'Stok: ')

/** A row shows at most this many stock chips. A fragrance with 8-9 sizes shows its first two sizes plus one "+N varian"
 *  chip, so its row stays short and the table fits the page; the editor lists every variant. */
const MAX_STOCK_CHIPS = 3

/** "+6 varian (6 habis)", "+5 varian (1 habis, 2 rendah)" or "+4 varian": the counts carry the meaning, not the colour. */
function restSummary(rest: readonly ProductVariant[]): string {
  const out = rest.filter((v) => stockLevel(v.stock) === 'out').length
  const low = rest.filter((v) => stockLevel(v.stock) === 'low').length
  const counts = [out > 0 && `${out} habis`, low > 0 && `${low} rendah`].filter(Boolean).join(', ')
  return counts ? `+${rest.length} varian (${counts})` : `+${rest.length} varian`
}

function StockChips({ variants }: { variants: readonly ProductVariant[] }) {
  const [expanded, setExpanded] = useState(false)
  const shown = variants.length > MAX_STOCK_CHIPS ? variants.slice(0, MAX_STOCK_CHIPS - 1) : variants
  const rest = variants.slice(shown.length)
  const restTone = rest.some((v) => stockLevel(v.stock) === 'out') ? 'out' : rest.some((v) => stockLevel(v.stock) === 'low') ? 'low' : 'ok'
  const restList = rest.map((v) => `${stockBadgeLabel(v.size)}${stockText(v.stock)}`).join(', ')
  return (
    // Allow long ERP size labels to wrap within the stock cell.
    <div className="flex flex-wrap gap-1 py-1.5">
      {shown.map((v) => (
        <Badge key={v.size} tone={STOCK_TONE[stockLevel(v.stock)]} className="max-w-full whitespace-normal">
          {stockBadgeLabel(v.size)}
          {stockText(v.stock)}
        </Badge>
      ))}
      {rest.length > 0 && (
        <>
          <button type="button" className="product-more" aria-expanded={expanded} title={restList} onClick={() => setExpanded(!expanded)}>
            <Badge tone={STOCK_TONE[restTone]}>{expanded ? 'Tampilkan lebih sedikit' : restSummary(rest)}</Badge>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          {expanded ? <div className="flex w-full flex-wrap gap-1">
            {rest.map(v => <Badge key={v.size} tone={STOCK_TONE[stockLevel(v.stock)]}>{stockBadgeLabel(v.size)}{stockText(v.stock)}</Badge>)}
          </div> : <span className="sr-only">: {restList}</span>}
        </>
      )}
    </div>
  )
}

export function ProductsTable({ rows, catName, loading, error, onRetry, selectedId, onEdit, onDelete, catalogueLocked = false, filtered, titleCount, footer }: ProductsTableProps) {
  const columns: Column<Product>[] = [
    {
      id: 'product',
      header: 'Produk',
      hideable: false,
      cell: (p) => (
        <div className="flex items-center gap-3 py-1.5">
          <div className="w-8 h-8 rounded-lg bg-paper-1 overflow-hidden flex-shrink-0 flex items-center justify-center">
            {p.imageUrl ? <img src={p.imageUrl} alt="" className="w-full h-full object-cover" /> : <Package className="w-4 h-4 text-ink-500" aria-hidden="true" />}
          </div>
          <div className="min-w-0">
            <p className="font-bold text-ink-900 text-sm">{p.name}</p>
            <p className="text-xs text-ink-700">{p.brand}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'stock',
      header: 'Varian & Stok',
      cell: (p) => <StockChips variants={p.variants} />,
    },
    { id: 'category', header: 'Kategori', cell: (p) => <span className="product-category text-sm text-ink-900"><span className="product-popin">Kategori · </span>{catName(p.categoryId)}</span> },
    {
      id: 'status',
      header: 'Status',
      cell: (p) => (
        // Below 2xl the source tags may wrap under the switch; the switch and its word always stay together.
        <div className="product-status flex flex-wrap items-center gap-x-1.5 gap-y-1 py-1.5">
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            {/* Read-only here: the status is changed inside the editor, where the whole product is saved at once. */}
            <Switch checked={p.isActive} onChange={noop} disabled size="sm" label={`Status ${p.name}`} className={READ_ONLY_SWITCH} />
            {/* M-8: the switch plus one state word; the source (ERP / internal) is a small neutral tag, never a second status. */}
            <span className="text-xs font-bold text-ink-700">{p.isActive ? 'Aktif' : 'Nonaktif'}</span>
          </span>
          {p.erpLinked && <Badge tone="neutral" className={SOURCE_TAG}>Dari ERP</Badge>}
          {p.erpLinked && <span id={`erp-nodelete-${p.id}`} className="sr-only">{ERP_LOCK_REASON}</span>}
          {p.sellable === false && <Badge tone="neutral" className={SOURCE_TAG}>Internal</Badge>}
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Aksi',
      hideable: false,
      align: 'right',
      cell: (p) => (
        <div className="product-actions flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <IconButton label={`Ubah ${p.name}`} onClick={() => onEdit(p)}><Edit2 className="w-4 h-4" /></IconButton>
          {!catalogueLocked && <IconButton
            tone="danger"
            disabled={p.erpLinked === true}
            label={`Hapus ${p.name}`}
            aria-describedby={p.erpLinked ? `erp-nodelete-${p.id}` : undefined}
            title={p.erpLinked ? ERP_LOCK_REASON : `Hapus ${p.name}`}
            className="disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() => onDelete(p)}
          >
            <Trash2 className="w-4 h-4" />
          </IconButton>}
        </div>
      ),
    },
  ]

  return (
    <DataTable
      caption="Daftar produk"
      title="Daftar produk"
      titleCount={titleCount}
      columns={columns}
      rows={rows}
      rowKey={(p) => p.id}
      loading={loading}
      error={error}
      onRetry={onRetry}
      selectedKey={selectedId}
      rowHeight={ROW_HEIGHT}
      columnPrefsKey="bo.products.columns"
      empty={<EmptyState icon={<Package />} title={filtered ? 'Tidak ada produk yang cocok' : 'Belum ada produk'} subtitle={filtered ? 'Ubah atau atur ulang filter.' : undefined} />}
      footer={footer}
    />
  )
}
