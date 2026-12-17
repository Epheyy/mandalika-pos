import './salesStaff/salesStaff.css'
import { useState, type ComponentProps } from 'react'
import type { Outlet, SalesStaff as SalesStaffRow } from '@mandalika/api'
import { ListFilter, Plus, UserRoundCheck } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { coveredOutlets, outletCoverageOf } from '../lib/outletCoverage'
import { Button } from '../ui/Button'
import { DataTable } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { ListSearch, Select } from '../ui/Field'
import { FilterBar } from '../ui/FilterBar'
import { MessageStrip } from '../ui/MessageStrip'
import { PageHeader } from '../ui/PageHeader'
import { SlideOver } from '../ui/SlideOver'
import { SalesStaffDialog } from './salesStaff/SalesStaffDialog'
import { salesStaffColumns } from './salesStaff/salesStaffColumns'
import { useSalesStaffEditor } from './salesStaff/useSalesStaffEditor'

const STATUS_OPTIONS = [
  { value: 'all', label: 'Semua status' },
  { value: 'active', label: 'Aktif' },
  { value: 'inactive', label: 'Nonaktif' },
]
const DEFAULT = { outletId: '', status: 'active', search: '' }

export default function SalesStaff() {
  const { user: me } = useAuth()
  const [filters, setFilters] = useState(DEFAULT)
  const [draft, setDraft] = useState<typeof DEFAULT | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const { outletId, status, search } = filters
  // Tim Sales uses the caller's full coverage. Its own outlet filter narrows the list.
  const oq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const outlets = coveredOutlets(oq.data ?? [], outletCoverageOf(me), me?.role === 'admin')
  const options = [{ value: '', label: 'Semua outlet saya' }, ...outlets.map(o => ({ value: o.id, label: o.name }))]
  const q = usePolledQuery<SalesStaffRow[]>(
    () => api.listSalesStaff({ outletId: outletId || undefined, active: status === 'all' ? undefined : status === 'active', q: search.trim() || undefined }),
    [outletId, status, search],
  )
  const rows = q.data ?? []
  const { editor, busy, error, open, close, save } = useSalesStaffEditor(async message => {
    setNote(message)
    await q.refetch()
  })
  const disabled = !outlets.length || !!oq.error || busy
  const columns = salesStaffColumns({ outlets, disabled, onEdit: s => { setNote(null); open(s) } })
  const activeFilters = Number(!!outletId) + Number(status !== 'active') + Number(!!search)
  const reset = () => setFilters(DEFAULT)
  const summary = [options.find(o => o.value === outletId)?.label, STATUS_OPTIONS.find(o => o.value === status)?.label, search].filter(Boolean).join(' · ')

  return (
    <div className="bo-worklist sales-team p-4 space-y-5">
      <PageHeader title="Tim Sales" meta="Kasir dapat memilih sales aktif di outlet penugasannya."
        actions={<Button icon={<Plus size={16} />} disabled={disabled} onClick={() => { setNote(null); open(null) }}>Tambah sales</Button>} />
      {note && <MessageStrip tone="success" onClose={() => setNote(null)}>{note}</MessageStrip>}
      {oq.error ? (
        <MessageStrip tone="error">Daftar outlet gagal dimuat. <Button variant="secondary" onClick={() => void oq.refetch()}>Coba lagi</Button></MessageStrip>
      ) : oq.data && !outlets.length && <MessageStrip tone="info">Belum ada outlet yang dapat Anda kelola.</MessageStrip>}
      {draft === null ? (
        <div className="team-filters">
          <FilterBar activeCount={activeFilters} onReset={reset}>
            <FilterBar.Search labelPosition="above" label="Cari sales" placeholder="Nama sales" value={search} onChange={v => setFilters(f => ({ ...f, search: v.slice(0, 100) }))} />
            <FilterBar.Select labelPosition="above" label="Outlet" value={outletId} options={options} onChange={v => setFilters(f => ({ ...f, outletId: v }))} />
            <FilterBar.Select labelPosition="above" label="Status" value={status} options={STATUS_OPTIONS} onChange={v => setFilters(f => ({ ...f, status: v }))} />
          </FilterBar>
        </div>
      ) : (
        <SlideOver open docked title="Filter tim sales" dirty={false} onClose={() => setDraft(null)}
          footer={<SlideOver.Footer>
            <Button variant="ghost" onClick={() => setDraft(DEFAULT)}>Atur ulang</Button>
            <Button onClick={() => { setFilters(draft); setDraft(null) }}>Terapkan</Button>
          </SlideOver.Footer>}>
          <div className="space-y-4">
            <ListSearch showLabel label="Cari sales" placeholder="Nama sales" value={draft.search} onChange={v => setDraft({ ...draft, search: v.slice(0, 100) })} />
            <Select label="Outlet" value={draft.outletId} onChange={e => setDraft({ ...draft, outletId: e.target.value })}>
              {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Select label="Status" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}>
              {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>
        </SlideOver>
      )}
      <div className="team-filter-mobile">
        <span className="text-sm text-ink-700">{summary}</span>
        <Button variant="secondary" icon={<ListFilter size={16} />} onClick={() => setDraft(filters)}>Filter ({activeFilters})</Button>
      </div>
      <DataTable caption="Daftar tim sales" title="Daftar tim sales" titleCount={q.data ? rows.length : undefined}
        columns={columns} rows={rows} rowKey={s => s.id} selectedKey={editor?.entry?.id}
        loading={q.loading || oq.loading} error={q.error ? `Gagal memuat tim sales. ${q.error}` : null} onRetry={() => void q.refetch()}
        empty={<EmptyState icon={<UserRoundCheck />} title={activeFilters ? 'Tidak ada sales yang cocok dengan filter.' : 'Belum ada sales aktif.'}
          subtitle={activeFilters ? 'Ganti atau atur ulang filter untuk melihat sales lain.' : 'Pilih semua status untuk melihat sales nonaktif.'}
          action={activeFilters ? <Button variant="secondary" onClick={reset}>Atur ulang filter</Button> : undefined} />}
      />
      {editor && <SalesStaffEditor key={editor.entry?.id ?? 'new'} entry={editor.entry} outlets={outlets}
        busy={busy} error={error} onClose={close}
        onSave={input => void save(input, editor.entry ? `${input.name} disimpan` : `${input.name} ditambahkan`)}
        onRelease={input => void save(input, null)} />}
    </div>
  )
}

// Fetch accounts only while the editor is mounted. A late response belongs to that form alone.
function SalesStaffEditor(props: Omit<ComponentProps<typeof SalesStaffDialog>, 'linkable'>) {
  const editable = !props.entry || props.entry.canEditDetails
  const links = usePolledQuery(() => editable ? api.listSalesStaffLinkableUsers() : Promise.resolve([]), [editable], 600000)
  return <SalesStaffDialog {...props} linkable={links.data ?? []} loadingLinks={editable && links.loading}
    linkError={links.error} retryLinks={() => void links.refetch()} />
}
