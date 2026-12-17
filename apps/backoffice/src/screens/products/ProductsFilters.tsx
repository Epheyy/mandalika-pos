import { useState } from 'react'
import { ListFilter, RotateCcw } from 'lucide-react'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Select } from '../../ui/Field'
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
const STOCK_OPTIONS = STOCK_ITEMS.map((i) => ({ value: i.id, label: i.id === 'low' ? `${i.label} (sisa 1–${LOW_STOCK_MAX})` : i.label }))

type Options = Pick<ProductsListState, 'kategori' | 'status' | 'stok' | 'urut'>
const defaults: Options = { kategori: '', status: '', stok: '', urut: 'terbaru' }

export function ProductsFilters({ state, categories, activeCount, onChange, onReset }: ProductsFiltersProps) {
  const categoryOptions = [{ value: '', label: 'Semua kategori' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]
  const [draft, setDraft] = useState<Options | null>(null)
  const controls = [
    { key: 'kategori', label: 'Kategori', options: categoryOptions },
    { key: 'status', label: 'Status', options: STATUS_OPTIONS },
    { key: 'stok', label: 'Stok', options: STOCK_OPTIONS },
    { key: 'urut', label: 'Urutkan', options: SORT_OPTIONS },
  ] as const
  const summary = controls.filter(c => state[c.key] !== defaults[c.key])
    .map(c => c.options.find(o => o.value === state[c.key])?.label ?? 'Kategori tidak dikenal')
  const fields = (values: Options, change: (patch: Partial<Options>) => void) => controls.map(({ key, label, options }) => (
    <Select key={key} label={label} value={values[key]} onChange={e => change({ [key]: e.target.value })}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  ))
  const { kategori, status, stok, urut } = state
  return (
    <div role="search" aria-label="Filter daftar produk">
      <div className="product-filters grid items-end gap-3">
        <FilterBar.Search labelPosition="above" label="Cari produk" placeholder="Nama, brand, SKU, barcode" value={state.q} onChange={q => onChange({ q })} />
        {!draft && <div className="product-selects">{fields(state, onChange)}</div>}
        <Button className="product-filter-toggle" variant="secondary" icon={<ListFilter size={16} />}
          onClick={() => setDraft({ kategori, status, stok, urut })}>
          Filter{summary.length > 0 && ' (' + summary.length + ')'}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <FilterBar.Scope />
        {summary.length > 0 && <p className="product-summary text-sm text-ink-700">{summary.join(' · ')}</p>}
        {activeCount > 0 && <Button variant="ghost" size="sm" icon={<RotateCcw size={16} />} onClick={onReset}>Atur ulang filter</Button>}
      </div>
      {draft && <Modal open title="Filter produk" onClose={() => setDraft(null)} confirmDiscard={false}
        footer={<div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft(defaults)}>Atur ulang</Button>
          <Button onClick={() => { onChange(draft); setDraft(null) }}>Terapkan</Button>
        </div>}>
        <div className="grid gap-4">{fields(draft, patch => setDraft({ ...draft, ...patch }))}</div>
      </Modal>}
    </div>
  )
}
