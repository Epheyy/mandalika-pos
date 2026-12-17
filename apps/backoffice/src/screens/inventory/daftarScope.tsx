import { useAuth } from '../../auth'
import { useOutlet } from '../../outlet'
import type { Column } from '../../ui/DataTable'
import { FilterBar } from '../../ui/FilterBar'
import { outletSelectValue, scopeOutletId } from './daftarStok'
import type { DaftarState } from './daftarStok'

/**
 * The outlet scope every Daftar Stok list shares: what the Outlet select shows (`outletValue`), the outlet a query
 * may name (`activeOutletId`: the scope outlet for a user who can switch, else none because the server clamps to the
 * one outlet they have) and the outlet label of the export summary. One place, so the lists never drift apart.
 */
export function useDaftarScope(state: DaftarState) {
  const { outlets, outletId, allowCombined, canSwitch } = useOutlet()
  const { user } = useAuth()
  const scope = scopeOutletId(outletId, allowCombined, user?.outletId ?? null)
  const outletName = (id: string) => outlets.find((o) => o.id === id)?.name ?? 'Outlet terpilih'
  return {
    allowCombined,
    activeOutletId: canSwitch && scope ? scope : null,
    outletValue: outletSelectValue(state, allowCombined, scope),
    /** The outlet part of the export's filter summary, from the query's `outletId`. */
    exportOutletLabel: (queryOutletId: string | undefined) =>
      queryOutletId === 'all' ? 'Semua outlet' : queryOutletId ? outletName(queryOutletId) : 'Outlet Anda',
  }
}

/** The Outlet select of the Daftar Stok lists; only a user who can switch outlets sees it. */
export function OutletScopeSelect({ value, onChange }: { value: string; onChange: (outlet: string) => void }) {
  const { outlets, allowCombined, canSwitch } = useOutlet()
  if (!canSwitch) return null
  return (
    <FilterBar.Select
      labelPosition="above"
      label="Outlet"
      value={value}
      onChange={onChange}
      options={[
        ...(allowCombined ? [{ value: '', label: 'Semua outlet' }] : []),
        ...outlets.map((o) => ({ value: o.id, label: o.name })),
      ]}
    />
  )
}

/** The search box of the Daftar Stok lists. */
export function DaftarSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  return <FilterBar.Search labelPosition="above" label="Cari produk, SKU, atau barcode" placeholder="Nama, SKU, atau barcode" value={value} onChange={onChange} />
}

type IdentityRow = { outletName: string; productName: string; variantSize: string; sku: string; stock: number }

/** Outlet, Produk (the SKU as a muted sub-line under the name), Ukuran and Stok: the leading columns of every Daftar Stok list. */
export function identityColumns<R extends IdentityRow>(): Column<R>[] {
  return [
    { id: 'outlet', header: 'Outlet', cell: (r) => r.outletName },
    {
      id: 'produk',
      header: 'Produk',
      cell: (r) => (
        <>
          <span className="font-bold">{r.productName}</span>
          <span className="block font-mono text-xs text-gray-500 whitespace-nowrap">{r.sku || '—'}</span>
        </>
      ),
    },
    { id: 'ukuran', header: 'Ukuran', align: 'right', cell: (r) => r.variantSize },
    { id: 'stok', header: 'Stok', align: 'right', cell: (r) => <span className="font-black">{r.stock}</span> },
  ]
}
