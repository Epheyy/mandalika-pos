import { useState } from 'react'
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import type { PosLayoutConfig } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { Button } from '../../../ui/Button'
import { Card } from '../../../ui/Card'
import { IconButton } from '../../../ui/IconButton'
import { Modal } from '../../../ui/Modal'
import { previewCatalog, type PreviewProps, type Tile } from './previewCatalog'

const money = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const price = (value: number) => 'Rp' + money.format(value)
const stockText = (n: number) => n === 0 ? 'Habis' : 'Stok ' + n

function PreviewTile({ tile, config }: { tile: Tile; config: PosLayoutConfig }) {
  const { product, variants, quick } = tile
  const stock = variants.reduce((n, v) => n + v.stock, 0)
  const prices = variants.map(v => v.price)
  const showRows = config.showVariants && !quick
  const size = quick && variantLabel(variants[0]!.size)
  return (
    <li>
      <strong>{product.name}</strong>
      {size && <span>{size}</span>}
      {showRows ? variants.map(v => (
        <div className="layout-variant" key={v.id ?? v.size}>
          <span>{variantLabel(v.size)}</span>
          {config.showPrice && <b>{price(v.price)}</b>}
          {config.showStock && <span data-empty={v.stock <= 0}>{stockText(v.stock)}</span>}
        </div>
      )) : config.showPrice && <b>{price(Math.min(...prices))}{new Set(prices).size > 1 ? '+' : ''}</b>}
      {((!showRows && config.showStock) || (!config.showStock && stock <= 0)) &&
        <span data-empty={stock <= 0}>{stockText(stock)}</span>}
    </li>
  )
}

export function LayoutPreview({ config, catalog }: PreviewProps) {
  const { categories, products, quick } = previewCatalog({ config, catalog })
  const [selection, setSelection] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [page, setPage] = useState(0)
  const choices = [
    ...(quick.length ? [{ id: 'quick', name: 'Cepat' }] : []),
    { id: 'all', name: 'Semua' },
    ...categories,
  ]
  const selected = selection === null ? choices[0]!.id : choices.some(c => c.id === selection) ? selection : 'all'
  const tiles = selected === 'quick' ? quick : selected === 'all' ? products : products.filter(t => t.product.categoryId === selected)
  const limit = config.gridCols * 2
  const pages = Math.ceil(tiles.length / limit)
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * limit

  const content = (
    <div className="layout-sample">
      <div role="group" aria-label="Kategori pratinjau" className="layout-filters">
        {choices.map(c => <button type="button" key={c.id} aria-pressed={selected === c.id}
          onClick={() => { setSelection(c.id); setPage(0) }}>{c.name}</button>)}
      </div>
      {tiles.length ? (
        <ul className="layout-tiles" aria-label="Produk di pratinjau" data-font={config.fontSize} data-columns={config.gridCols}>
          {tiles.slice(start, start + limit).map(tile =>
            <PreviewTile key={tile.quick ? tile.variants[0]!.id : tile.product.id} tile={tile} config={config} />)}
        </ul>
      ) : <p>Belum ada produk aktif di pilihan ini.</p>}
      {pages > 1 && (
        <div className="layout-pagination">
          <span role="status">{start + 1}–{Math.min(start + limit, tiles.length)} dari {tiles.length} produk</span>
          <IconButton label="Produk sebelumnya" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={18} /></IconButton>
          <IconButton label="Produk berikutnya" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={18} /></IconButton>
        </div>
      )}
      <p className="layout-note">Contoh dari katalog lintas outlet. Harga dan stok di tablet bisa berbeda.</p>
    </div>
  )
  return (
    <>
      <Card className="layout-preview" id="layout-preview">
        <div className="layout-heading">
          <h3 tabIndex={-1}>Pratinjau katalog</h3>
          <Button variant="ghost" size="sm" icon={<Maximize2 size={16} />} onClick={() => setExpanded(true)}>Perbesar</Button>
        </div>
        {content}
      </Card>
      <Modal title="Pratinjau katalog" size="2xl" open={expanded} onClose={() => setExpanded(false)} confirmDiscard={false}>
        {content}
      </Modal>
    </>
  )
}
