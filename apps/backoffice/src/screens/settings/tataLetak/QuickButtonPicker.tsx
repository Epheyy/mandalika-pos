import type { Product, ProductVariant } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Field'

/** Sizes a quick button may point at: variants with an id that are not paused. */
export function pickableSizes(product: Product): Array<ProductVariant & { id: string }> {
  return product.variants.filter((v): v is ProductVariant & { id: string } => !!v.id && v.isActive !== false)
}

interface Props {
  products: readonly Product[]
  /** The picked product (state lives in the section). */
  picked: Product | null
  variantId: string
  /** Variant ids that already are buttons. */
  taken: ReadonlySet<string>
  full: boolean
  onPickProduct: (productId: string) => void
  onPickVariant: (variantId: string) => void
  onAdd: (variantId: string) => void
}

/** Pick a product, then one of its sizes, then add it as a quick button. Paused products are not offered. */
export function QuickButtonPicker({ products, picked, variantId, taken, full, onPickProduct, onPickVariant, onAdd }: Props) {
  const offered = products.filter((p) => p.isActive !== false && pickableSizes(p).length > 0)
  const sizes = picked ? pickableSizes(picked) : []
  const already = variantId !== '' && taken.has(variantId)
  const canAdd = !full && variantId !== '' && !already
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-52 flex-1">
        <Select label="Produk" value={picked?.id ?? ''} onChange={(e) => onPickProduct(e.target.value)}>
          <option value="">Pilih produk…</option>
          {offered.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
      </div>
      <div className="min-w-32">
        <Select label="Ukuran" value={variantId} disabled={!picked} onChange={(e) => onPickVariant(e.target.value)}>
          <option value="">Pilih ukuran…</option>
          {sizes.map((v) => (
            <option key={v.id} value={v.id}>{variantLabel(v.size) || 'Satu ukuran'}</option>
          ))}
        </Select>
      </div>
      <Button data-testid="quick-add" size="sm" disabled={!canAdd} onClick={() => onAdd(variantId)} title={already ? 'Ukuran ini sudah jadi tombol cepat.' : undefined}>
        Tambah
      </Button>
    </div>
  )
}
