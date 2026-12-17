import { useState } from 'react'
import type { StockIoStatus, StockIoSummary } from '@mandalika/api'
import { ArrowLeftRight } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useActiveOutletId, useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { STOCK_IO_STATUS } from '../../lib/labels/stockIo'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Select } from '../../ui/Field'
import { ListTitle } from '../../ui/ListTitle'
import { Pagination } from '../../ui/Pagination'
import { StatusBadge } from '../../ui/StatusBadge'
import { fmtDate } from '../requisitions/requisitionStatus'
import { newDocumentOutlet } from './stockIoRoute'

const PAGE_SIZES = [25, 50, 100]
const STATUS_OPTIONS = Object.entries(STOCK_IO_STATUS) as [StockIoStatus, { label: string }][]

const OUTLET_COLUMN: Column<StockIoSummary> = {
  id: 'outlet',
  header: 'Outlet',
  cell: (r) => <span className="text-sm text-ink-700">{r.outletName ?? '—'}</span>,
}

const COLUMNS: Column<StockIoSummary>[] = [
  { id: 'number', header: 'No.', cell: (r) => <span className="font-mono text-sm text-ink-900">{r.number}</span> },
  { id: 'date', header: 'Tanggal', align: 'right', cell: (r) => (
      <span className="inline-flex flex-wrap items-center gap-2 text-sm text-ink-700">
        {fmtDate(r.transactionDate)}
        {r.backdated && <StatusBadge tone="warn" label="Tanggal lampau" />}
      </span>
    ),
  },
  { id: 'status', header: 'Status', cell: (r) => <StatusBadge map={STOCK_IO_STATUS} value={r.status} /> },
  { id: 'lines', header: 'Baris', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.lineCount}</span> },
  { id: 'in', header: 'Masuk', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.inQty}</span> },
  { id: 'out', header: 'Keluar', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.outQty}</span> },
  { id: 'by', header: 'Dibuat oleh', cell: (r) => <span className="text-sm text-ink-700">{r.createdByName ?? '—'}</span> },
]

interface StockIoListProps {
  /** An outlet named by the URL (lokasi=outlet:id); the new-document target when there is one. */
  routeOutletId?: string
  onCreate: (outletId: string) => void
  onOpen: (id: string, outletId: string) => void
}

/** Stok Masuk/Keluar list. The list follows the active outlet scope; a new document names its own outlet. */
export function StockIoList({ routeOutletId, onCreate, onOpen }: StockIoListProps) {
  const { user } = useAuth()
  const { outletId: switcherOutlet, allowCombined, outlets } = useOutlet()
  const activeOutlet = useActiveOutletId()
  const isAdmin = user?.role === 'admin'
  const canWrite = isAdmin || (user?.permissions ?? []).includes('manage_inventory')
  // In the combined view (no active outlet) a document is raised for one outlet picked here (like Permintaan Barang).
  const needsOutlet = allowCombined && !switcherOutlet
  const [picked, setPicked] = useState('')
  const target = newDocumentOutlet(routeOutletId, activeOutlet, picked)

  // Status and page are screen state; changing either, or the active outlet, goes back to page 1.
  const [status, setStatus] = useState<StockIoStatus | ''>('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]!)
  const q = usePolledQuery(
    () => api.listStockIo({ ...(status ? { status } : {}), page, limit: pageSize }),
    [activeOutlet, status, page, pageSize],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  // The combined view mixes outlets, so each row names its own.
  const columns = activeOutlet ? COLUMNS : [COLUMNS[0]!, OUTLET_COLUMN, ...COLUMNS.slice(1)]

  return (
    <div className="space-y-5">
      <ListTitle
        className="px-0 py-0"
        title="Stok Masuk/Keluar"
        description="Catat barang yang masuk atau keluar dari outlet, lengkap dengan alasannya."
        actions={canWrite ? (
          <Button onClick={() => target && onCreate(target)} disabled={!target} title={!target ? 'Pilih outlet dulu' : undefined}>
            + Dokumen baru
          </Button>
        ) : undefined}
      />
      <div className="flex flex-wrap items-end gap-4">
        {canWrite && needsOutlet && !routeOutletId && (
          <div className="min-w-0 grow basis-64 max-w-sm">
            <Select label="Outlet untuk dokumen baru" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Pilih outlet…</option>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </div>
        )}
        <div className="min-w-0 grow basis-64 max-w-sm">
          <Select
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as StockIoStatus | '')
              setPage(1)
            }}
          >
            <option value="">Semua</option>
            {STATUS_OPTIONS.map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </div>
      </div>
      <DataTable
        caption="Daftar dokumen stok masuk dan keluar"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading}
        error={q.error ? `Daftar dokumen gagal dimuat: ${q.error}` : null}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => onOpen(r.id, r.outletId)}
        empty={<EmptyState icon={<ArrowLeftRight />} title={status ? 'Tidak ada dokumen dengan status ini' : 'Belum ada dokumen stok masuk/keluar'} />}
        footer={
          <Pagination
            page={page} totalPages={Math.max(1, Math.ceil(total / pageSize))} total={total} onChange={setPage}
            pageSize={pageSize} onPageSizeChange={(size) => { setPageSize(size); setPage(1) }} pageSizes={PAGE_SIZES}
          />
        }
      />
    </div>
  )
}
