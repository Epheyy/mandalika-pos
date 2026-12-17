import { useMemo } from 'react'
import { ArrowDown, Package } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { LocationLinks } from './LocationLinks'
import { TableSkeleton } from '../../components/Skeleton'
import { Card } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'
import { LocationStockView } from './LocationStockView'
import { hasBelowPar, matrixColumns } from './overviewColumns'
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

const STOCK_OVERVIEW_SCHEMA = { ...OVERVIEW_SCHEMA, low: { key: 'par', default: false } }

export function OverviewMatrix() {
  const q = usePolledQuery(() => api.getInventoryOverview(), [])
  const data = q.data

  // Search, location type, page and page size are in the URL; so is the location opened from the list of locations.
  const [state, setState] = useListState(STOCK_OVERVIEW_SCHEMA)
  const search = state.q
  const kindFilter = kindFilterOf(state.jenis)
  const pageSize = overviewSizeOf(state.per)
  const route = useRoute()
  const picked = locationFromPath(route.path, ['inventori', 'stok'])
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

  const shownIds = useMemo(() => filteredLocations.map((l) => l.id), [filteredLocations])

  const matches = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    if (!q) return data.rows
    return data.rows.filter(
      (r) =>
        r.productName.toLowerCase().includes(q) ||
        (r.sku ?? '').toLowerCase().includes(q) ||
        (r.variantSize ?? '').toLowerCase().includes(q),
    )
  }, [data, search])

  // Count variants once, even if several visible outlets are below their PAR.
  const belowPar = useMemo(() => matches.filter(row => hasBelowPar(row, shownIds)), [matches, shownIds])
  const onlyLow = kindFilter !== 'warehouse' && state.low
  const filteredRows = onlyLow ? belowPar : matches
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize))
  // A page past the end (a stale link) shows the last one.
  const page = Math.min(overviewPageOf(state.hal), totalPages)
  const visibleRows = filteredRows.slice((page - 1) * pageSize, page * pageSize)

  // Drill-in: one location's stock, opened from the list of locations. "Kembali" steps back to the matrix as it was.
  if (picked && !data && q.loading) return <TableSkeleton />
  const toMatrix = () => void backOrNavigate('#/inventori/stok', (path) => path[0] === 'inventori' && path[1] === 'stok' && locationFromPath(path, ['inventori', 'stok']) === null)
  if (picked && !selectedLoc) return (
    <div className="space-y-4">
      <Button variant="secondary" onClick={toMatrix}>Kembali ke Ikhtisar</Button>
      <p role="alert">{q.error ? 'Stok lokasi gagal dimuat.' : 'Lokasi tidak tersedia dalam cakupan Anda.'}</p>
      {q.error && <Button onClick={() => void q.refetch()}>Coba lagi</Button>}
    </div>
  )
  if (selectedLoc) {
    return <LocationStockView key={selectedLoc.id} location={selectedLoc} onBack={toMatrix} />
  }

  const handleKindChange = (k: KindFilter) => setState({ jenis: kindFilterCode(k), low: k !== 'warehouse' && onlyLow, hal: 1 })

  const handleSearch = (v: string) => setState({ q: v, hal: 1 }, { replace: true })

  const handlePageSizeChange = (s: number) => setState({ per: s, hal: 1 })

  return (
    <div className="inventory-matrix space-y-4">
      <FilterBar
        onReset={() => setState({ q: '', jenis: 'outlet', low: false, hal: 1 })}
        activeCount={[search !== '', kindFilter !== 'outlet', onlyLow].filter(Boolean).length}
      >
        <FilterBar.Select
          labelPosition="above"
          label="Jenis lokasi"
          value={kindFilter}
          onChange={(k) => handleKindChange(k as KindFilter)}
          options={KIND_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
        />
        <FilterBar.Search labelPosition="above" label="Cari produk" placeholder="Nama produk, varian, atau SKU" value={search} onChange={handleSearch} />
        {kindFilter !== 'warehouse' && (
          <label className="inventory-par flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyLow} onChange={e => setState({ low: e.target.checked, hal: 1 })} />
            Di bawah PAR{data && ` (${belowPar.length})`}
          </label>
        )}
      </FilterBar>

      <LocationLinks locations={filteredLocations} onOpen={loc => void navigate(locationHash(['inventori', 'stok'], loc))} />

      {data && (data.rows.length === 0 || filteredLocations.length === 0) ? (
        <Card className="overflow-clip">
          <EmptyState icon={<Package />} title={data.rows.length === 0 ? 'Belum ada data stok' : 'Tidak ada lokasi untuk tipe ini'} />
        </Card>
      ) : (
        <DataTable
          caption="Stok produk per lokasi"
          title="Stok produk per lokasi"
          titleCount={data ? filteredRows.length : undefined}
          titleActions={
            belowPar.length > 0 ? (
              <span className="inline-flex items-center gap-1 text-[13px] text-ink-700">
                <ArrowDown size={15} className="text-danger" aria-hidden="true" /> Stok di bawah PAR
              </span>
            ) : undefined
          }
          rowHeight={52}
          columns={matrixColumns(filteredLocations, data?.locations.length ?? filteredLocations.length)}
          rows={visibleRows}
          rowKey={(row) => `${row.productId}|${row.variantSize}`}
          loading={q.loading && !data}
          error={q.error ? `Stok produk gagal dimuat: ${q.error}` : null}
          onRetry={() => void q.refetch()}
          empty={<EmptyState icon={<Package />} title={onlyLow ? 'Tidak ada varian di bawah PAR untuk filter ini' : 'Tidak ada produk yang cocok'} />}
          footer={
            data && filteredRows.length > 0 ? (
              <Pagination
                page={page}
                totalPages={totalPages}
                total={filteredRows.length}
                onChange={(hal) => setState({ hal })}
                pageSize={pageSize}
                onPageSizeChange={handlePageSizeChange}
              />
            ) : undefined
          }
        />
      )}
    </div>
  )
}
