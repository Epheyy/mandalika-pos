import { useState } from 'react'
import type { DeadStockResponse, DeadStockRow, Outlet } from '@mandalika/api'
import { PackageX } from 'lucide-react'
import { api } from '../../api'
import { downloadCsvText } from '../../lib/csvUtils'
import { DEFAULT_TIMEZONE } from '../../lib/businessDay'
import { navigate } from '../../lib/router/navigate'
import { useListState } from '../../lib/router/useListState'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { FilterBar } from '../../ui/FilterBar'
import { Pagination } from '../../ui/Pagination'
import { resolveOutletZone } from '../stockio/stockIoForm'
import { DaftarSearch, OutletScopeSelect, identityColumns, useDaftarScope } from './daftarScope'
import { DAFTAR_SCHEMA, LIST_KINDS, cardLinkFor, deadStockQuery, lastSoldListLabel, listKind, summaryLine } from './daftarStok'
import type { DaftarState } from './daftarStok'
import { lastCountedLabel } from './lastCounted'
import { StockLevelsList } from './StockLevelsList'
import { deadDayOptions, inTransitLabel } from './stockHealth'

// The list scans every outlet's ledger: refresh it slowly (the inputs refetch at once).
const LIST_REFRESH_MS = 60_000
const ZONES_REFRESH_MS = 600_000

const rowKey = (r: DeadStockRow) => `${r.outletId}|${r.productId}|${r.variantSize}`

type SetState = ReturnType<typeof useListState<DaftarState>>[1]

/** Daftar Stok: the cross-outlet lists Stok mati (no sale for the cut-off), Stok rendah and Stok berlebih. */
export function DaftarStok() {
  const [state, setState] = useListState(DAFTAR_SCHEMA)
  const kind = listKind(state)
  if (kind === 'mati') return <DeadStockList state={state} setState={setState} />
  return <StockLevelsList kind={kind} state={state} setState={setState} />
}

function DeadStockList({ state, setState }: { state: DaftarState; setState: SetState }) {
  const page = Math.max(1, state.hal)

  // The select and the query share one scope; see useDaftarScope.
  const { activeOutletId, allowCombined, outletValue, exportOutletLabel } = useDaftarScope(state)
  const query = deadStockQuery(state, allowCombined, activeOutletId)
  const q = usePolledQuery<DeadStockResponse>(
    () => api.listDeadStock(query),
    [query.outletId, query.deadDays, query.q, query.page, query.limit],
    LIST_REFRESH_MS,
  )
  const zoneQ = usePolledQuery<Outlet[]>(() => api.listOutlets(), [], ZONES_REFRESH_MS)

  // The last known saved cut-off keeps a non-standard one in the picker without being a query dependency.
  const [knownSaved, setKnownSaved] = useState<number | null>(null)
  const savedDeadDays = q.data?.savedDeadDays
  if (savedDeadDays !== undefined && savedDeadDays !== knownSaved) setKnownSaved(savedDeadDays)
  const batasValue = state.batas || (knownSaved === null ? '' : String(knownSaved))

  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / state.per))
  const nowIso = new Date().toISOString()
  const zoneOf = (rowOutletId: string) => resolveOutletZone(zoneQ.data, rowOutletId, zoneQ.error !== null) ?? DEFAULT_TIMEZONE

  const columns: Column<DeadStockRow>[] = [
    ...identityColumns<DeadStockRow>(),
    { id: 'perjalanan', header: 'Dalam perjalanan', align: 'right', cell: (r) => inTransitLabel(r.inTransit) },
    { id: 'terjual', header: 'Terakhir terjual', cell: (r) => lastSoldListLabel(r.daysSinceSale) },
    { id: 'dihitung', header: 'Terakhir dihitung', cell: (r) => lastCountedLabel(r.lastCountedAt, zoneOf(r.outletId), nowIso) },
  ]

  const exportCsv = async () => {
    const { page: _page, limit: _limit, ...filters } = query
    const text = await api.exportDeadStock(filters)
    downloadCsvText(text, 'stok-mati.csv')
  }

  const activeCount = [state.outlet, state.batas, state.q].filter((v) => v !== '').length

  return (
    <div className="space-y-4">
      <FilterBar
        onReset={() => setState({ outlet: '', batas: '', q: '', hal: 1 })}
        activeCount={activeCount}
        actions={
          <ExportButton
            rowCount={q.data ? total : null}
            filterSummary={[
              exportOutletLabel(query.outletId),
              `Batas ${q.data?.deadDays ?? batasValue} hari`,
              ...(query.q ? [`Cari "${query.q}"`] : []),
            ]}
            onExport={exportCsv}
          />
        }
      >
        <FilterBar.Chips label="Jenis daftar" items={LIST_KINDS} value="mati" onChange={(daftar) => setState({ daftar, hal: 1 })} />
        <OutletScopeSelect value={outletValue} onChange={(v) => setState({ outlet: v, hal: 1 })} />
        <FilterBar.Select
          labelPosition="above"
          label="Batas"
          value={batasValue}
          onChange={(v) => setState({ batas: v === String(knownSaved) ? '' : v, hal: 1 })}
          options={
            knownSaved === null
              ? [{ value: '', label: '...' }]
              : deadDayOptions(knownSaved).map((d) => ({ value: String(d), label: `${d} hari` }))
          }
          disabled={knownSaved === null}
        />
        <DaftarSearch value={state.q} onChange={(v) => setState({ q: v, hal: 1 }, { replace: true })} />
      </FilterBar>

      {q.data && <p className="text-sm font-bold text-ink-700">{summaryLine(q.data.summary)}</p>}

      <DataTable
        caption="Stok mati per outlet dan varian"
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        loading={q.loading && !q.data}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState icon={<PackageX />} title="Tidak ada stok mati untuk filter ini." />}
        onRowClick={(r) => void navigate(cardLinkFor(r, zoneOf(r.outletId), nowIso))}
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
