import { useState } from 'react'
import type { DupCandidate, ListResult } from '@mandalika/api'
import { Users } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Pagination } from '../../ui/Pagination'

interface DupCandidatesProps {
  onReview: (id: string) => void
  refreshKey: number
}

const date = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })

export default function DupCandidates({ onReview, refreshKey }: DupCandidatesProps) {
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(50)
  const q = usePolledQuery<ListResult<DupCandidate>>(
    () => api.listDupCandidates('pending', page, limit),
    [refreshKey, page, limit],
  )
  const total = q.data?.meta?.total
  const columns: Column<DupCandidate>[] = [
    { id: 'existing', header: 'Pelanggan lama', cell: c => (
      <span className="block py-2">
        <span className="font-medium">{c.existingCustomer.name}</span>
        <span className="block text-[13px] text-ink-700 md:hidden">Profil baru · {c.newCustomer.name}<br />{c.phone}<br />{date.format(new Date(c.createdAt))}</span>
      </span>
    ) },
    { id: 'new', header: 'Pelanggan baru', hideOnMobile: true, cell: c => c.newCustomer.name },
    { id: 'phone', header: 'Nomor telepon', hideOnMobile: true, cell: c => c.phone },
    { id: 'created', header: 'Terdeteksi', align: 'right', hideOnMobile: true, cell: c => date.format(new Date(c.createdAt)) },
    { id: 'action', header: 'Aksi', align: 'right', cell: c => <Button size="sm" variant="secondary" onClick={() => onReview(c.id)}>Tinjau</Button> },
  ]
  return (
    <div className="customer-table">
      <DataTable caption="Duplikat" title="Perlu ditinjau" titleCount={total} columns={columns}
        rows={q.data?.data ?? []} rowKey={c => c.id} rowHeight={60} loading={q.loading}
        error={q.error} onRetry={() => void q.refetch()}
        empty={<EmptyState icon={<Users />} title="Tidak ada duplikat untuk ditinjau." />}
        footer={total !== undefined && (total > 25 || page > 1) && <Pagination
          page={page} total={total} totalPages={Math.ceil(total / limit)} pageSize={limit} onChange={setPage}
          onPageSizeChange={n => { setPage(1); setLimit(n) }} />} />
    </div>
  )
}
