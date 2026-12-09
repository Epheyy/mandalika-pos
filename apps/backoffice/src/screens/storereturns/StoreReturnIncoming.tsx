import type { StoreReturn } from '@mandalika/api'
import { useEffect } from 'react'
import { PackageCheck } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { useLastKnown } from '../../lib/useLastKnown'
import { useListState } from '../../lib/router/useListState'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { FilterBar } from '../../ui/FilterBar'
import { MessageStrip } from '../../ui/MessageStrip'
import { Pagination } from '../../ui/Pagination'
import { fmtDateTime } from './storeReturnStatus'
import {
  STORE_RETURN_LIST_SCHEMA,
  STORE_RETURN_PAGE_SIZES,
  storeReturnPageOf,
  storeReturnSizeOf,
} from './storeReturnRoute'

const COLUMNS: Column<StoreReturn>[] = [
  { id: 'number', header: 'Nomor', cell: (r) => <span className="font-mono text-sm text-ink-900">{r.number}</span> },
  { id: 'outlet', header: 'Outlet', cell: (r) => <span className="text-sm text-ink-700">{r.outletName}</span> },
  { id: 'warehouse', header: 'Gudang', cell: (r) => <span className="text-sm text-ink-700">{r.warehouseName}</span> },
  { id: 'sent', header: 'Dikirim', cell: (r) => <span className="text-sm text-ink-700">{fmtDateTime(r.sentAt)}</span> },
  { id: 'lines', header: 'Baris', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.lineCount}</span> },
  { id: 'qty', header: 'Jumlah', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.totalQty}</span> },
]

/** Retur masuk: every sent Retur still waiting at a warehouse, across all outlets. Admin and "Semua Outlet" managers only. */
export function StoreReturnIncoming({ onOpen, onTotal }: { onOpen: (id: string) => void; onTotal?: (total: number | undefined) => void }) {
  const [state, setState] = useListState(STORE_RETURN_LIST_SCHEMA)
  const page = storeReturnPageOf(state.hal)
  const pageSize = storeReturnSizeOf(state.per)
  const q = usePolledQuery(
    () => api.listStoreReturns({ status: 'sent', outletId: 'all', ...(state.q ? { q: state.q } : {}), page, limit: pageSize }),
    [state.q, page, pageSize],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const loadedTotal = useLastKnown(q.data ? total : undefined, state.q, q.data)
  // Tell the parent header; clear on leaving the tab so a stale count never shows.
  useEffect(() => {
    onTotal?.(loadedTotal)
    return () => onTotal?.(undefined)
  }, [loadedTotal, onTotal])
  return (
    <>
      <MessageStrip tone="info">Retur yang sudah dikirim dan menunggu diterima gudang.</MessageStrip>
      <FilterBar onReset={() => setState({ q: '', hal: 1 })} activeCount={state.q ? 1 : 0}>
        <FilterBar.Search labelPosition="above" label="Cari nomor retur" value={state.q} onChange={(v) => setState({ q: v, hal: 1 }, { replace: true })} placeholder="RT-…" />
      </FilterBar>
      <DataTable
        caption="Retur menunggu diterima di gudang"
        title="Retur masuk"
        titleCount={loadedTotal}
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading}
        error={q.error ? `Daftar retur gagal dimuat: ${q.error}` : null}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => onOpen(r.id)}
        empty={<EmptyState icon={<PackageCheck />} title="Tidak ada retur yang menunggu diterima."
          subtitle={state.q ? 'Tidak ada yang cocok dengan nomor itu. Atur ulang filter untuk melihat semuanya.' : 'Retur dari outlet muncul di sini setelah dikirim, sampai gudang menerimanya.'} />}
        footer={
          <Pagination
            page={page} totalPages={Math.max(1, Math.ceil(total / pageSize))} total={total} onChange={(hal) => setState({ hal })}
            pageSize={pageSize} onPageSizeChange={(per) => setState({ per, hal: 1 })} pageSizes={[...STORE_RETURN_PAGE_SIZES]}
          />
        }
      />
    </>
  )
}
