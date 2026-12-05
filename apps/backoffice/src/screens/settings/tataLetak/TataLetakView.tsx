import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import type { Outlet, PosLayout, Product } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { Button } from '../../../ui/Button'
import { Card } from '../../../ui/Card'
import { Input, Select } from '../../../ui/Field'
import { IconButton } from '../../../ui/IconButton'
import { Switch } from '../../../ui/Switch'
import { Seg } from '../struk/BlockEditor'
import type { Notice } from '../struk/StrukView'
import {
  CATEGORY_ORDER_NOTE, QUICK_BUTTONS_MAX, VIRTUAL_STANDAR_KEY, orderedCategories, outletLayoutNames, quickCounter,
  type EditorAction, type EditorState, type LayoutCatalog,
} from './layoutEditor'
import { QuickButtonPicker } from './QuickButtonPicker'
import { SortableRows, type SortableRow } from './SortableRows'

export interface TataLetakViewProps {
  state: EditorState
  dispatch: (a: EditorAction) => void
  layouts: readonly PosLayout[]
  outlets: readonly Outlet[]
  catalog: LayoutCatalog
  showVirtualStandar: boolean
  /** The select value: a layout id, VIRTUAL_STANDAR_KEY, or a placeholder for an unsaved layout. */
  selectedKey: string
  /** "Dipakai di N outlet", or null while the layout is unsaved. */
  usedBy: number | null
  notice: Notice | null
  saving: boolean
  productSearch: string
  onProductSearch: (q: string) => void
  pickedProductId: string
  pickedVariantId: string
  onPickProduct: (productId: string) => void
  onPickVariant: (variantId: string) => void
  onSelect: (key: string) => void
  onNew: () => void
  onDuplicate: () => void
  onRename: () => void
  onDelete: () => void
  onAssign: () => void
  onSave: () => void
  onReload: () => void
}

// Shown for ids the loaded catalogue does not hold (e.g. a product live only at an outlet this user cannot see).
// They are kept on save, so the copy must not urge removal.
const UNKNOWN_PRODUCT = 'Produk tidak ditemukan di katalog yang terlihat — tetap tersimpan'
const SEARCH_RESULTS_MAX = 8

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card className="space-y-3 p-5">
      <div>
        <h3 className="font-black text-ink-900">{title}</h3>
        {hint && <p className="text-xs text-ink-700">{hint}</p>}
      </div>
      {children}
    </Card>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm font-bold text-ink-900">{label}</span>
      {children}
    </div>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <IconButton tone="danger" label={label} onClick={onClick}>
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </IconButton>
  )
}

const FONT_OPTIONS = [{ value: 'md', label: 'Sedang' }, { value: 'lg', label: 'Besar' }] as const
const COL_OPTIONS = ([2, 3, 4, 6] as const).map((n) => ({ value: n, label: String(n) }))
const SHOWS = [
  { field: 'showPrice', label: 'Tampilkan harga' },
  { field: 'showStock', label: 'Tampilkan stok' },
  { field: 'showVariants', label: 'Tampilkan varian' },
] as const

/** New categoryOrder after dragging one visible row. Saved ids the catalogue cannot show are kept after the visible ones (R-3). */
export function moveCategoryOrder(visibleIds: readonly string[], from: number, to: number, saved: readonly string[]): string[] {
  const ids = [...visibleIds]
  const [id] = ids.splice(from, 1)
  ids.splice(to, 0, id as string)
  const seen = new Set(ids)
  return [...ids, ...saved.filter((x) => !seen.has(x))]
}

/** The Tata Letak Kasir editor without its data fetching. */
export function TataLetakView(p: TataLetakViewProps) {
  const { state, dispatch, catalog } = p
  const c = state.config
  const productById = new Map(catalog.products.map((x) => [x.id, x]))
  const variantById = new Map<string, { product: Product; size: string; live: boolean }>()
  for (const prod of catalog.products) {
    for (const v of prod.variants) if (v.id) variantById.set(v.id, { product: prod, size: v.size, live: v.isActive !== false })
  }
  const placed = new Set(c.productOrder)
  const query = p.productSearch.trim().toLowerCase()
  const matches = query === ''
    ? []
    : catalog.products.filter((x) => !placed.has(x.id) && x.name.toLowerCase().includes(query)).slice(0, SEARCH_RESULTS_MAX)
  const picked = productById.get(p.pickedProductId) ?? null
  const names = outletLayoutNames(p.layouts, p.outlets)
  const cannotDelete = state.layoutId === null || state.isDefault

  const options = [
    ...(p.showVirtualStandar ? [{ key: VIRTUAL_STANDAR_KEY, label: 'Standar' }] : []),
    ...p.layouts.map((l) => ({ key: l.id, label: l.name })),
  ]
  const known = options.some((o) => o.key === p.selectedKey)

  const categoryRows: SortableRow[] = orderedCategories(catalog.categories, c.categoryOrder).map((cat) => {
    const hidden = c.hiddenCategoryIds.includes(cat.id)
    return {
      id: cat.id,
      name: `kategori ${cat.name}`,
      muted: hidden,
      content: <span className="truncate">{cat.name}</span>,
      actions: <Switch size="sm" label={`Sembunyikan ${cat.name}`} checked={hidden} onChange={() => dispatch({ type: 'toggleHidden', id: cat.id })} />,
    }
  })
  const moveCategory = (from: number, to: number) => {
    dispatch({ type: 'setCategoryOrder', ids: moveCategoryOrder(categoryRows.map((r) => r.id), from, to, c.categoryOrder) })
  }

  const productRows: SortableRow[] = c.productOrder.map((id) => {
    const prod = productById.get(id)
    return {
      id,
      name: prod ? `produk ${prod.name}` : 'produk tidak ditemukan',
      content: <span className={prod ? 'truncate' : 'truncate text-ink-700'}>{prod ? prod.name : UNKNOWN_PRODUCT}</span>,
      actions: <RemoveButton label={`Hapus produk ${prod?.name ?? 'tidak ditemukan'}`} onClick={() => dispatch({ type: 'removeProduct', id })} />,
    }
  })

  const quickRows: SortableRow[] = c.quickButtons.map((b) => {
    const hit = variantById.get(b.variantId)
    const paused = !!hit && (hit.product.isActive === false || !hit.live)
    const size = hit ? variantLabel(hit.size) : ''
    const nameWithSize = hit ? [hit.product.name, size].filter(Boolean).join(' ') : ''
    return {
      id: b.variantId,
      name: hit ? `tombol ${nameWithSize}` : 'tombol cepat',
      content: hit ? (
        <>
          <span className="truncate">{size ? `${hit.product.name} · ${size}` : hit.product.name}</span>
          {paused && <span className="flex-shrink-0 rounded-md border border-paper-2 px-1.5 py-0.5 text-[11px] font-bold text-ink-700">Nonaktif</span>}
        </>
      ) : <span className="truncate text-ink-700">{UNKNOWN_PRODUCT}</span>,
      actions: <RemoveButton label={hit ? `Hapus tombol cepat ${nameWithSize}` : 'Hapus tombol cepat tidak ditemukan'} onClick={() => dispatch({ type: 'removeQuickButton', variantId: b.variantId })} />,
    }
  })

  return (
    <div className="max-w-5xl space-y-4">
      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-lg font-black text-ink-900">Tata Letak Kasir</h2>
          <p className="text-xs text-ink-700">Pengaturan › Tata Letak Kasir. Berlaku untuk outlet yang memakai tata letak ini; tablet mengambilnya saat sinkron berikutnya.</p>
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-44">
            <Select label="Tata letak" value={p.selectedKey} onChange={(e) => p.onSelect(e.target.value)}>
              {!known && <option value={p.selectedKey}>{state.name.trim() || 'Tata letak baru'}</option>}
              {options.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={p.onNew}>Baru</Button>
            <Button size="sm" variant="secondary" onClick={p.onDuplicate}>Duplikat</Button>
            <Button size="sm" variant="secondary" onClick={p.onRename}>Ganti nama</Button>
            <Button size="sm" variant="secondary" onClick={p.onDelete} disabled={cannotDelete} title={cannotDelete ? 'Tata letak Standar tidak bisa dihapus.' : undefined}>Hapus</Button>
            <Button size="sm" variant="secondary" onClick={p.onAssign} disabled={p.usedBy === null} title={p.usedBy === null ? 'Simpan dulu untuk memilih outlet.' : undefined}>Atur outlet</Button>
          </div>
          <span className="text-sm font-bold text-ink-700">{p.usedBy === null ? 'Belum disimpan' : `Dipakai di ${p.usedBy} outlet`}</span>
          <Button className="ml-auto" size="sm" loading={p.saving} onClick={p.onSave}>Simpan</Button>
        </div>
        {p.notice && (
          <div role="alert" className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-bold ${p.notice.tone === 'error' ? 'bg-danger-bg text-danger' : 'bg-ok-bg text-ok'}`}>
            <p className="flex-1">{p.notice.text}</p>
            {p.notice.reload && <Button size="sm" variant="secondary" onClick={p.onReload}>Muat ulang</Button>}
          </div>
        )}
      </Card>

      <div inert={p.saving} aria-busy={p.saving} className="space-y-4">
        <Section title="Tampilan">
          <Row label="Ukuran huruf">
            <Seg label="Ukuran huruf" value={c.fontSize} options={FONT_OPTIONS} onChange={(value) => dispatch({ type: 'setFontSize', value })} />
          </Row>
          <div>
            <Row label="Kolom produk">
              <Seg label="Kolom produk" value={c.gridCols} options={COL_OPTIONS} onChange={(value) => dispatch({ type: 'setGridCols', value })} />
            </Row>
            <p className="mt-1 text-xs text-ink-700">Jumlah kolom di layar terlebar; layar lebih sempit memakai lebih sedikit.</p>
          </div>
          {SHOWS.map(({ field, label }) => (
            <Row key={field} label={label}>
              <Switch label={label} checked={c[field]} onChange={(value) => dispatch({ type: 'setShow', field, value })} />
            </Row>
          ))}
        </Section>

        <Section title="Kategori" hint={CATEGORY_ORDER_NOTE}>
          {categoryRows.length === 0
            ? <p className="text-sm text-ink-700">Belum ada kategori.</p>
            : (
              <div className="space-y-1">
                <p className="pr-3 text-right text-[11px] font-bold uppercase tracking-wide text-ink-700">Sembunyikan</p>
                <SortableRows label="Urutan kategori" rows={categoryRows} onMove={moveCategory} />
              </div>
            )}
          {c.categoryOrder.length > 0 && (
            <div>
              <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'setCategoryOrder', ids: [] })}>Kembalikan ke urutan Produk › Kategori</Button>
            </div>
          )}
        </Section>

        <Section title="Urutan produk" hint="Produk yang tidak diatur tampil setelahnya, dengan urutan biasa.">
          <Input label="Cari produk" type="search" value={p.productSearch} onChange={(e) => p.onProductSearch(e.target.value)} />
          {matches.length > 0 && (
            <ul className="divide-y divide-paper-2 rounded-xl border border-paper-2">
              {matches.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="truncate text-sm font-bold text-ink-900">{m.name}</span>
                  <Button size="sm" variant="secondary" aria-label={`Tambah ${m.name}`} onClick={() => dispatch({ type: 'addProduct', id: m.id })}>Tambah</Button>
                </li>
              ))}
            </ul>
          )}
          {productRows.length > 0 && <SortableRows label="Urutan produk" rows={productRows} onMove={(from, to) => dispatch({ type: 'moveProduct', from, to })} />}
        </Section>

        <Section title="Outlet">
          {p.outlets.length === 0 ? (
            <p className="text-sm text-ink-700">Belum ada outlet.</p>
          ) : (
            <ul className="divide-y divide-paper-2 rounded-xl border border-paper-2">
              {p.outlets.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                  <span className="font-bold text-ink-900">{o.name}</span>
                  <span className="text-ink-700">{`Memakai: ${names.get(o.id) ?? 'Standar'}`}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Tombol cepat">
          <p className="text-sm font-bold text-ink-900">
            Tombol cepat <span data-testid="quick-counter">{quickCounter(c.quickButtons.length)}</span>
          </p>
          <QuickButtonPicker
            products={catalog.products}
            picked={picked}
            variantId={p.pickedVariantId}
            taken={new Set(c.quickButtons.map((b) => b.variantId))}
            full={c.quickButtons.length >= QUICK_BUTTONS_MAX}
            onPickProduct={p.onPickProduct}
            onPickVariant={p.onPickVariant}
            onAdd={(variantId) => dispatch({ type: 'addQuickButton', variantId })}
          />
          {quickRows.length > 0 && <SortableRows label="Urutan tombol cepat" rows={quickRows} onMove={(from, to) => dispatch({ type: 'moveQuickButton', from, to })} />}
        </Section>
      </div>
    </div>
  )
}
