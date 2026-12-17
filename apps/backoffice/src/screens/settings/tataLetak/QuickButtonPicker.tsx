import { useState } from 'react'
import { catalogMatches } from './layoutEditor'
import type { Product, ProductVariant } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { Button } from '../../../ui/Button'
import { ListSearch, Select } from '../../../ui/Field'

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
  const [term, setTerm] = useState('')
  const offered = products.filter(p => p.isActive !== false && p.sellable !== false && pickableSizes(p).length > 0 && catalogMatches(p, term))
  const selected = offered.find(p => p.id === picked?.id)
  const sizes = selected ? pickableSizes(selected) : []
  const already = variantId !== '' && taken.has(variantId)
  const canAdd = !full && sizes.some(v => v.id === variantId) && !already
  return (
    <div className="layout-picker">
      <ListSearch label="Cari produk tombol cepat" placeholder="Cari nama atau SKU" value={term} onChange={value => {
        setTerm(value)
        onPickProduct('')
      }} />
      <div className="layout-pick-fields">
        <Select label="Produk" disabled={full || !offered.length} value={selected?.id ?? ''} onChange={(e) => onPickProduct(e.target.value)}>
          <option value="">Pilih produk…</option>
          {offered.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>

        <Select label="Ukuran" value={variantId} disabled={full || !selected} onChange={(e) => onPickVariant(e.target.value)}>
          <option value="">Ukuran…</option>
          {sizes.map((v) => (
            <option key={v.id} value={v.id}>{variantLabel(v.size) || 'Satu ukuran'}</option>
          ))}
        </Select>
        <Button data-testid="quick-add" variant="secondary" disabled={!canAdd} onClick={() => onAdd(variantId)} title={already ? 'Ukuran ini sudah jadi tombol cepat.' : undefined}>
          Tambah
        </Button>
      </div>
      {full ? <p role="status">Batas 24 tombol tercapai. Hapus satu tombol untuk menambah yang baru.</p>
        : already ? <p role="status">Ukuran ini sudah menjadi tombol cepat.</p>
        : !offered.length && <p role="status">Tidak ada produk aktif yang cocok.</p>}
    </div>
  )
}
