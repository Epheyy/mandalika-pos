import type { Outlet, StockLevelRow, StockLevelsResponse } from '@mandalika/api'
import { PackageCheck, PackageMinus } from 'lucide-react'
import { api } from '../../api'
import { downloadCsvText } from '../../lib/csvUtils'
import { DEFAULT_TIMEZONE } from '../../lib/businessDay'
import { navigate } from '../../lib/router/navigate'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { FilterBar } from '../../ui/FilterBar'
import { Pagination } from '../../ui/Pagination'
import { resolveOutletZone } from '../stockio/stockIoForm'
import { DaftarSearch, OutletScopeSelect, identityColumns, useDaftarScope } from './daftarScope'
import { LIST_KINDS, avgPerDayLabel, levelsCardLinkFor, levelsSummaryLine, minParts, stockLevelsQuery } from './daftarStok'
import type { DaftarState, ListKind } from './daftarStok'
import { daysOfInventoryLabel, inTransitLabel } from './stockHealth'

// Same cadence as Stok mati: the lists scan every outlet's ledger, so refresh slowly (the inputs refetch at once).
const LIST_REFRESH_MS = 60_000
const ZONES_REFRESH_MS = 600_000

const rowKey = (r: StockLevelRow) => `${r.outletId}|${r.productId}|${r.variantSize}`

const rateColumns: Column<StockLevelRow>[] = [
  { id: 'jual', header: 'Jual/hari', align: 'right', cell: (r) => avgPerDayLabel(r.soldLast30, r.sellingDays) },
  { id: 'hari', header: 'Hari persediaan', align: 'right', cell: (r) => daysOfInventoryLabel(r.daysOfInventory) },
]

const LOW_COLUMNS: Column<StockLevelRow>[] = [
  ...identityColumns<StockLevelRow>(),
  { id: 'min', header: 'Min', align: 'right', cell: (r) => {
      const min = minParts(r)
      return (
        <>
          <div>{min.value}</div>
          {min.source && <div className="text-xs text-gray-500 whitespace-nowrap">{min.source}</div>}
        </>
      )
    } },
  { id: 'perjalanan', header: 'Dalam perjalanan', align: 'right', cell: (r) => inTransitLabel(r.inTransit) },
  { id: 'diminta', header: 'Diminta', align: 'right', cell: (r) => inTransitLabel(r.outstanding) },
  ...rateColumns,
  { id: 'saran', header: 'Saran', align: 'right', cell: (r) => <span className="font-black">{r.saran ?? 0}</span> },
]

const OVER_COLUMNS: Column<StockLevelRow>[] = [
  ...identityColumns<StockLevelRow>(),
  { id: 'maks', header: 'Maks', align: 'right', cell: (r) => r.maxLevel ?? '-' },
  { id: 'lebih', header: 'Lebih', align: 'right', cell: (r) => r.over ?? 0 },
  ...rateColumns,
]

type Props = {
  kind: Exclude<ListKind, 'mati'>
  state: DaftarState
  setState: (patch: Partial<DaftarState>, opts?: { replace?: boolean }) => void
}

/** Daftar Stok, Stok rendah / Stok berlebih: the cross-outlet lists of variants at or under their minimum, or over their Maks. */
export function StockLevelsList({ kind, state, setState }: Props) {
  const low = kind === 'rendah'
  const apiKind = low ? 'low' : 'over'
  const page = Math.max(1, state.hal)

  // The select and the query share one scope; see useDaftarScope.
  const { activeOutletId, allowCombined, outletValue, exportOutletLabel } = useDaftarScope(state)
  const query = stockLevelsQuery(state, apiKind, allowCombined, activeOutletId)
  const q = usePolledQuery<StockLevelsResponse>(
    () => api.listStockLevels(query),
    [query.kind, query.outletId, query.q, query.page, query.limit],
    LIST_REFRESH_MS,
  )
  const zoneQ = usePolledQuery<Outlet[]>(() => api.listOutlets(), [], ZONES_REFRESH_MS)

  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / state.per))
  const nowIso = new Date().toISOString()
  const zoneOf = (rowOutletId: string) => resolveOutletZone(zoneQ.data, rowOutletId, zoneQ.error !== null) ?? DEFAULT_TIMEZONE

  const exportCsv = async () => {
    const { page: _page, limit: _limit, ...filters } = query
    const text = await api.exportStockLevels(filters)
    downloadCsvText(text, low ? 'stok-rendah.csv' : 'stok-berlebih.csv')
  }

  const activeCount = [state.outlet, state.q].filter((v) => v !== '').length
  const emptyTitle = low ? 'Tidak ada stok rendah untuk filter ini.' : 'Tidak ada stok berlebih untuk filter ini.'

  return (
    <div className="space-y-4">
      <FilterBar
        onReset={() => setState({ outlet: '', q: '', hal: 1 })}
        activeCount={activeCount}
        actions={
          <ExportButton
            rowCount={q.data ? total : null}
            filterSummary={[
              exportOutletLabel(query.outletId),
              ...(query.q ? [`Cari "${query.q}"`] : []),
            ]}
            onExport={exportCsv}
          />
        }
      >
        <FilterBar.Chips label="Jenis daftar" items={LIST_KINDS} value={kind} onChange={(daftar) => setState({ daftar, hal: 1 })} />
        <OutletScopeSelect value={outletValue} onChange={(v) => setState({ outlet: v, hal: 1 })} />
        <DaftarSearch value={state.q} onChange={(v) => setState({ q: v, hal: 1 }, { replace: true })} />
      </FilterBar>

      {q.data && <p className="text-sm font-bold text-ink-700">{levelsSummaryLine(q.data.summary, apiKind)}</p>}

      <DataTable
        caption={low ? 'Stok rendah per outlet dan varian' : 'Stok berlebih per outlet dan varian'}
        columns={low ? LOW_COLUMNS : OVER_COLUMNS}
        rows={rows}
        rowKey={rowKey}
        loading={q.loading && !q.data}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState icon={low ? <PackageMinus /> : <PackageCheck />} title={emptyTitle} />}
        onRowClick={(r) => void navigate(levelsCardLinkFor(r, zoneOf(r.outletId), nowIso))}
        footer={
          <Pagination
            page={page}
            totalPages={totalPages}
            total={total}
            onChange={(p) => setState({ hal: p })}
            pageSize={state.per}
            onPageSizeChange={(s) => setState({ per: s, hal: 1 })}
          />
        }
      />
    </div>
  )
}
