import type { Category } from '@mandalika/api'
import { FilterBar } from '../../ui/FilterBar'
import { LOW_STOCK_MAX, SORT_OPTIONS, STATUS_ITEMS, STOCK_ITEMS, type ProductsListState } from './productsListState'

interface ProductsFiltersProps {
  state: ProductsListState
  categories: readonly Category[]
  activeCount: number
  onChange: (patch: Partial<ProductsListState>) => void
  onReset: () => void
}

// The chip labels stay the source of the export file name; the selects spell out what "all" and "low" mean.
const STATUS_OPTIONS = STATUS_ITEMS.map((i) => ({ value: i.id, label: i.id === '' ? 'Semua status' : i.label }))
const STOCK_OPTIONS = STOCK_ITEMS.map((i) => ({ value: i.id, label: i.id === 'low' ? `${i.label} (${LOW_STOCK_MAX} atau kurang)` : i.label }))

export function ProductsFilters({ state, categories, activeCount, onChange, onReset }: ProductsFiltersProps) {
  const categoryOptions = [{ value: '', label: 'Semua kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]
  return (
    <FilterBar onReset={onReset} activeCount={activeCount}>
      <FilterBar.Search labelPosition="above" label="Cari produk" placeholder="Nama, brand, SKU, barcode" value={state.q} onChange={(q) => onChange({ q })} />
      <FilterBar.Select labelPosition="above" label="Kategori" value={state.kategori} onChange={(kategori) => onChange({ kategori })} options={categoryOptions} />
      <FilterBar.Select labelPosition="above" label="Status" value={state.status} onChange={(status) => onChange({ status })} options={STATUS_OPTIONS} />
      <FilterBar.Select labelPosition="above" label="Stok" value={state.stok} onChange={(stok) => onChange({ stok })} options={STOCK_OPTIONS} />
      <FilterBar.Select labelPosition="above" label="Urutkan" value={state.urut} onChange={(urut) => onChange({ urut })} options={SORT_OPTIONS} />
      <FilterBar.Scope />
    </FilterBar>
  )
}
