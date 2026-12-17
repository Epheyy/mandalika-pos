import { useMemo } from 'react'
import type { IngredientOverviewRow, InventoryOverviewLocation } from '@mandalika/api'
import { FlaskConical } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { LocationLinks } from '../inventory/LocationLinks'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'
import { IngredientLocationStockView } from './IngredientLocationStockView'
import { formatQty, visibleTotal } from '../../lib/matrixTotals'
import { useListState } from '../../lib/router/useListState'
import { useRoute } from '../../lib/router/useRoute'
import { backOrNavigate, navigate } from '../../lib/router/navigate'
import { FilterBar } from '../../ui/FilterBar'
import {
  OVERVIEW_SCHEMA,
  kindFilterCode,
  kindFilterOf,
  locationFromPath,
  locationHash,
  overviewPageOf,
  overviewSizeOf,
} from '../inventory/overviewRoute'

type KindFilter = 'outlet' | 'warehouse' | 'semua'

const KIND_OPTIONS: { id: KindFilter; label: string }[] = [
  { id: 'outlet', label: 'Outlet' },
  { id: 'warehouse', label: 'Gudang' },
  { id: 'semua', label: 'Semua' },
]

function ingredientColumns(locations: InventoryOverviewLocation[]): Column<IngredientOverviewRow>[] {
  const ids = locations.map(l => l.id)
  return [
    {
      id: 'name', header: 'Bahan', sticky: true, width: 220,
      cell: row => <span className="inventory-variant">
        <span className="font-bold">{row.ingredientName}</span>
        <span className="inventory-sku">{row.sku || row.unit}</span>
      </span>,
    },
    ...locations.map((loc): Column<IngredientOverviewRow> => ({
      id: loc.id, header: loc.name, align: 'right',
      cell: row => formatQty(row.cells.find(c => c.locationId === loc.id)?.qty ?? 0, row.unit),
    })),
    {
      id: 'visible', header: 'Total lokasi tampil', align: 'right',
      cell: row => <strong>{formatQty(visibleTotal(row.cells, ids, c => c.qty), row.unit)}</strong>,
    },
    { id: 'all', header: 'Total semua lokasi', align: 'right', cell: row => <strong>{formatQty(row.total, row.unit)}</strong> },
  ]
}

export function IngredientOverviewMatrix() {
  const q = usePolledQuery(() => api.getIngredientOverview(), [])
  const data = q.data

  // Search, location type, page and page size are in the URL; so is the location opened from the list of locations.
  const [state, setState] = useListState(OVERVIEW_SCHEMA)
  const search = state.q
  const kindFilter = kindFilterOf(state.jenis)
  const pageSize = overviewSizeOf(state.per)
  const route = useRoute()
  const picked = locationFromPath(route.path, ['inventori', 'bahan'], 1)
  const selectedLoc = useMemo(() => {
    const hit = picked && data ? data.locations.find((l) => l.kind === picked.kind && l.id === picked.id) : undefined
    return hit ? { kind: hit.kind, id: hit.id, name: hit.name } : null
  }, [picked?.kind, picked?.id, data]) // eslint-disable-line react-hooks/exhaustive-deps

  // All hooks must run unconditionally before any early return
  const filteredLocations = useMemo(() => {
    if (!data) return []
    return kindFilter === 'semua'
      ? data.locations
      : data.locations.filter((l) => l.kind === kindFilter)
  }, [data, kindFilter])

  const filteredRows = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.rows
    return data.rows.filter(
      (r) =>
        r.ingredientName.toLowerCase().includes(q) ||
        (r.sku ?? '').toLowerCase().includes(q),
    )
  }, [data, search])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  // A page past the end (a stale link) shows the last one.
  const page = Math.min(overviewPageOf(state.hal), totalPages)
  const visibleRows = filteredRows.slice((page - 1) * pageSize, page * pageSize)

  // Drill-in: one location's stock, opened from the list of locations. "Kembali" steps back to the matrix as it was.
  if (picked && !data && q.loading) return <TableSkeleton />
  const toMatrix = () => void backOrNavigate('#/inventori/bahan', (path) => path[0] === 'inventori' && path[1] === 'bahan' && locationFromPath(path, ['inventori', 'bahan'], 1) === null)
  if (picked && !selectedLoc) return (
    <div className="space-y-4">
      <Button variant="secondary" onClick={toMatrix}>Kembali ke Ikhtisar</Button>
      <p role="alert">{q.error ? 'Stok bahan gagal dimuat.' : 'Lokasi tidak tersedia dalam cakupan Anda.'}</p>
      {q.error && <Button onClick={() => void q.refetch()}>Coba lagi</Button>}
    </div>
  )
  if (selectedLoc) {
    return <IngredientLocationStockView location={selectedLoc} onBack={toMatrix} />
  }

  const emptyTitle = !data?.rows.length ? 'Belum ada data stok bahan'
    : !filteredLocations.length ? 'Tidak ada lokasi untuk tipe ini' : 'Tidak ada bahan yang cocok'

  return (
    <div className="inventory-matrix space-y-4">
      <FilterBar onReset={() => setState({ q: '', jenis: 'outlet', hal: 1 })}
        activeCount={Number(!!search) + Number(kindFilter !== 'outlet')}>
        <FilterBar.Select labelPosition="above" label="Jenis lokasi" value={kindFilter}
          onChange={k => setState({ jenis: kindFilterCode(k as KindFilter), hal: 1 })}
          options={KIND_OPTIONS.map(o => ({ value: o.id, label: o.label }))} />
        <FilterBar.Search labelPosition="above" label="Cari bahan" placeholder="Nama bahan atau SKU" value={search}
          onChange={q => setState({ q, hal: 1 }, { replace: true })} />
      </FilterBar>
      <LocationLinks locations={filteredLocations} onOpen={loc => void navigate(locationHash(['inventori', 'bahan', 'ikhtisar'], loc))} />
      <DataTable
        caption="Stok bahan per lokasi"
        title="Stok bahan per lokasi"
        titleCount={data && filteredLocations.length ? filteredRows.length : undefined}
        columns={ingredientColumns(filteredLocations)}
        rows={filteredLocations.length ? visibleRows : []}
        rowKey={r => r.ingredientId}
        loading={q.loading && !data}
        error={q.error ? 'Stok bahan gagal dimuat.' : null}
        onRetry={() => void q.refetch()}
        empty={<EmptyState icon={<FlaskConical />} title={emptyTitle} />}
        footer={filteredLocations.length > 0 && filteredRows.length > 0 && (
          <Pagination page={page} totalPages={totalPages} total={filteredRows.length} pageSize={pageSize}
            onChange={hal => setState({ hal })} onPageSizeChange={per => setState({ per, hal: 1 })} />
        )}
      />
    </div>
  )
}
