import { useState } from 'react'
import type { StockIoSummary } from '@mandalika/api'
import { ArrowLeftRight, Plus } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useActiveOutletId, useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { STOCK_IO_STATUS } from '../../lib/labels/stockIo'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Select } from '../../ui/Field'
import { PageHeader } from '../../ui/PageHeader'
import { StatusBadge } from '../../ui/StatusBadge'
import { fmtDate } from '../requisitions/requisitionStatus'
import { newDocumentOutlet } from './stockIoRoute'

const COLUMNS: Column<StockIoSummary>[] = [
  { id: 'number', header: 'No.', cell: (r) => <span className="font-mono text-sm text-ink-900">{r.number}</span> },
  { id: 'date', header: 'Tanggal', cell: (r) => <span className="text-sm text-ink-700">{fmtDate(r.postedAt ?? r.submittedAt ?? r.createdAt)}</span> },
  { id: 'status', header: 'Status', cell: (r) => <StatusBadge map={STOCK_IO_STATUS} value={r.status} /> },
  { id: 'lines', header: 'Baris', cell: (r) => <span className="text-sm text-ink-700">{r.lineCount}</span> },
  { id: 'in', header: 'Masuk', cell: (r) => <span className="text-sm text-ink-700">{r.inQty}</span> },
  { id: 'out', header: 'Keluar', cell: (r) => <span className="text-sm text-ink-700">{r.outQty}</span> },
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

  const q = usePolledQuery(() => api.listStockIo({ limit: 100 }), [])
  const rows = q.data?.data ?? []

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stok Masuk/Keluar"
        subtitle="Catat barang yang masuk atau keluar dari outlet, lengkap dengan alasannya."
        actions={canWrite ? (
          <Button onClick={() => target && onCreate(target)} disabled={!target} title={!target ? 'Pilih outlet dulu' : undefined} icon={<Plus className="w-4 h-4" />}>
            + Dokumen baru
          </Button>
        ) : undefined}
      />
      {canWrite && needsOutlet && !routeOutletId && (
        <div className="max-w-xs">
          <Select label="Outlet untuk dokumen baru" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Pilih outlet…</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
        </div>
      )}
      <DataTable
        caption="Daftar dokumen stok masuk dan keluar"
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading}
        error={q.error ? `Daftar dokumen gagal dimuat: ${q.error}` : null}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => onOpen(r.id, r.outletId)}
        empty={<EmptyState icon={<ArrowLeftRight />} title="Belum ada dokumen stok masuk/keluar" />}
      />
    </div>
  )
}
