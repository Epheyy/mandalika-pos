import { useState } from 'react'
import type { Outlet, SalesStaff as SalesStaffRow } from '@mandalika/api'
import { Plus, UserRoundCheck } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { countLabel } from '../lib/countLabel'
import { coveredOutlets, outletCoverageOf } from '../lib/outletCoverage'
import { Button } from '../ui/Button'
import { DataTable } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { FilterBar } from '../ui/FilterBar'
import { MessageStrip } from '../ui/MessageStrip'
import { PageHeader } from '../ui/PageHeader'
import { SalesStaffDialog } from './salesStaff/SalesStaffDialog'
import { salesStaffColumns } from './salesStaff/salesStaffColumns'
import { useSalesStaffEditor } from './salesStaff/useSalesStaffEditor'

type StatusFilter = 'active' | 'inactive' | 'all'

const STATUS_OPTIONS = [
  { value: 'all', label: 'Semua' },
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
] as const

/** "Tim Sales": the per-outlet list of people the cashier can pick as Sales. The server enforces every rule. */
export default function SalesStaff() {
  const { user: me } = useAuth()
  const [outletId, setOutletId] = useState('')
  const [status, setStatus] = useState<StatusFilter>('active')
  const [search, setSearch] = useState('')
  const [note, setNote] = useState<string | null>(null)

  const oq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const outlets = coveredOutlets(oq.data ?? [], outletCoverageOf(me), me?.role === 'admin')
  const q = usePolledQuery<SalesStaffRow[]>(
    () => api.listSalesStaff({ outletId: outletId || undefined, active: status === 'all' ? undefined : status === 'active', q: search.trim() || undefined }),
    [outletId, status, search],
  )
  const rows = q.data ?? []
  const { editor, busy, error: saveError, open: openEditor, close: closeEditor, save } = useSalesStaffEditor(async (n) => {
    setNote(n)
    await q.refetch()
  })

  const resetFilters = () => {
    setOutletId('')
    setStatus('active')
    setSearch('')
  }
  const activeFilters = (outletId ? 1 : 0) + (status !== 'active' ? 1 : 0) + (search ? 1 : 0)
  // Status is on its default (Aktif) and nothing else narrows the list: inactive staff may still exist.
  const onlyDefaultActive = status === 'active' && !outletId && !search
  const columns = salesStaffColumns({ outlets, onEdit: (s) => { setNote(null); void openEditor(s) } })

  return (
    <div className="space-y-5 p-6">
      <PageHeader
        title="Tim Sales"
        meta={q.data ? `${countLabel(rows.length, 'sales')}${status === 'active' ? ' aktif' : status === 'inactive' ? ' nonaktif' : ''}` : undefined}
        subtitle="Orang yang bisa dipilih sebagai Sales di kasir, per outlet."
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => { setNote(null); void openEditor(null) }}>Tambah sales</Button>
        }
      />

      {note && (
        <MessageStrip tone="success" onClose={() => setNote(null)}>{note}</MessageStrip>
      )}

      <FilterBar onReset={resetFilters} activeCount={activeFilters}>
        <FilterBar.Select
          labelPosition="above"
          label="Outlet"
          value={outletId}
          onChange={setOutletId}
          options={[{ value: '', label: 'Semua' }, ...outlets.map((o) => ({ value: o.id, label: o.name }))]}
        />
        <FilterBar.Select labelPosition="above" label="Status" value={status} onChange={(v) => setStatus(v as StatusFilter)} options={STATUS_OPTIONS} />
        <FilterBar.Search labelPosition="above" label="Cari sales" placeholder="Cari nama..." value={search} onChange={setSearch} />
      </FilterBar>

      <DataTable
        caption="Daftar tim sales"
        title="Daftar sales"
        titleCount={q.data ? rows.length : undefined}
        columns={columns}
        rows={rows}
        rowKey={(s) => s.id}
        loading={q.loading && !q.data}
        error={q.error ? `Gagal memuat tim sales. ${q.error}` : null}
        onRetry={() => void q.refetch()}
        empty={
          <EmptyState
            icon={<UserRoundCheck />}
            title={onlyDefaultActive ? 'Belum ada staf aktif.' : activeFilters > 0 ? 'Tidak ada sales yang cocok dengan filter.' : 'Belum ada staf. Tambahkan staf agar muncul di layar kasir.'}
            subtitle={onlyDefaultActive ? 'Staf nonaktif tidak muncul di kasir. Pilih Status Semua untuk melihatnya.' : activeFilters > 0 ? 'Filter menyembunyikan semua staf. Atur ulang filter untuk melihat semuanya.' : undefined}
            action={activeFilters > 0 ? <Button variant="secondary" onClick={resetFilters}>Atur ulang filter</Button> : undefined}
          />
        }
      />

      {editor && (
        <SalesStaffDialog
          key={editor.entry?.id ?? 'new'}
          entry={editor.entry}
          outlets={outlets}
          linkable={editor.linkable}
          busy={busy}
          error={saveError}
          onSave={(input) => void save(input, editor.entry ? `${input.name} disimpan` : `${input.name} ditambahkan`)}
          onRelease={(input) => void save(input, null)}
          onClose={closeEditor}
        />
      )}
    </div>
  )
}
