import '../stockDocument.css'
import './storeReturns.css'
import { usePastEndRedirect } from '../../lib/pastEndRedirect'
import { useResetPageOnChange } from '../../lib/useResetPageOnChange'
import { SlideOver } from '../../ui/SlideOver'
import { Input, Select } from '../../ui/Field'
import { useEffect, useRef, useState } from 'react'
import type { StoreReturn } from '@mandalika/api'
import { ArrowLeft, ListFilter, Plus, Undo2 } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useActiveOutletId, useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { useLastKnown } from '../../lib/useLastKnown'
import { STORE_RETURN_STATUS } from '../../lib/labels/storeReturn'
import { countLabel } from '../../lib/countLabel'
import { canCheckInReturns, type NavUser } from '../../lib/navAccess'
import { backOrNavigate, navigate } from '../../lib/router/navigate'
import { useListState } from '../../lib/router/useListState'
import { useRoute } from '../../lib/router/useRoute'
import { TableSkeleton } from '../../components/Skeleton'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { FilterBar } from '../../ui/FilterBar'
import { MessageStrip } from '../../ui/MessageStrip'
import { PageHeader } from '../../ui/PageHeader'
import { Pagination } from '../../ui/Pagination'
import { StatusBadge } from '../../ui/StatusBadge'
import { Tabs } from '../../ui/Tabs'
import { StoreReturnDetail } from './StoreReturnDetail'
import { StoreReturnEditor } from './StoreReturnEditor'
import { fmtDateTime } from './storeReturnStatus'
import {
  STORE_RETURN_LIST_SCHEMA,
  STORE_RETURN_PAGE_SIZES,
  isStoreReturnListPath,
  storeReturnHash,
  storeReturnPageOf,
  storeReturnSizeOf,
  storeReturnStatusOf,
  storeReturnTabOf,
  storeReturnViewFromPath,
  type StoreReturnView,
} from './storeReturnRoute'

/** Retur ke Gudang screen. Outlet staff see their own outlet's returns; admins and All-outlet managers also get Retur masuk. */
export default function StoreReturns() {
  const { user } = useAuth()
  const canRequest = user?.role === 'admin' || !!user?.permissions?.includes('request_stock')
  // The view lives in the path: #/retur-gudang, /baru, /<id>, /<id>/ubah.
  const view = storeReturnViewFromPath(useRoute().path)
  const go = (to: StoreReturnView, replace = false) => void navigate(storeReturnHash(to), { replace })
  const toList = () => void backOrNavigate(storeReturnHash({ kind: 'list' }), isStoreReturnListPath)
  const saved = (id: string) => go({ kind: 'detail', id }, true)
  const leaveEdit = (id: string) => {
    const isDetail = (path: readonly string[]) => {
      const v = storeReturnViewFromPath(path)
      return v.kind === 'detail' && v.id === id
    }
    void backOrNavigate(storeReturnHash({ kind: 'detail', id }), isDetail, { replace: true })
  }
  if (view.kind === 'create' && canRequest) return <div className="bo-worklist stock-doc-page ret-page p-4"><StoreReturnEditor onCancel={toList} onSaved={saved} /></div>
  if (view.kind === 'edit' && canRequest) return <div className="bo-worklist stock-doc-page ret-page p-4"><StoreReturnEdit key={view.id} id={view.id} onBack={() => leaveEdit(view.id)} onSaved={leaveEdit} /></div>
  if (view.kind === 'detail' || view.kind === 'edit') {
    return <div className="bo-worklist stock-doc-page ret-page p-4"><StoreReturnDetail key={view.id} id={view.id} onBack={toList} onEdit={(r) => go({ kind: 'edit', id: r.id })} /></div>
  }
  return <StoreReturnList canRequest={canRequest} onCreate={() => go({ kind: 'create' })} onOpen={(id) => go({ kind: 'detail', id })} />
}

interface StoreReturnEditProps {
  id: string
  onBack: () => void
  onSaved: (id: string) => void
}

/** The edit form for a draft, loaded by id so a reload or a pasted link lands on it. */
function StoreReturnEdit({ id, onBack, onSaved }: StoreReturnEditProps) {
  // Loaded once: the form seeds its fields from the draft, and a poll must not re-seed what the user is typing.
  const q = usePolledQuery<StoreReturn>(() => api.getStoreReturn(id), [id], 24 * 3600 * 1000)
  const activeOutlet = useActiveOutletId()
  const [openedFor] = useState(activeOutlet)
  const r = q.data
  const mayEdit = !!r && r.status === 'draft' && openedFor === r.outletId
  const bounced = useRef(false)
  useEffect(() => {
    if (!r || mayEdit || bounced.current) return
    bounced.current = true
    onBack()
  }, [r, mayEdit, onBack])
  if (!r || !mayEdit) {
    return (
      <div className="space-y-5">
        <PageHeader title="Retur ke Gudang" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>} />
        <Card className="p-8">{q.error ? <MessageStrip tone="error">{q.error} <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip> : <TableSkeleton />}</Card>
      </div>
    )
  }
  return <StoreReturnEditor draft={r} onCancel={onBack} onSaved={onSaved} />
}

const NEEDS_OUTLET_ID = 'store-return-needs-outlet'

const STATUS_OPTIONS = [{ value: '', label: 'Semua status' }, ...Object.entries(STORE_RETURN_STATUS).map(([value, v]) => ({ value, label: v.label }))]

const COLUMNS: Column<StoreReturn>[] = [
  { id: 'number', header: 'Nomor retur', cell: r => <span className="font-semibold text-brand-strong">{r.number}</span> },
  { id: 'outlet', header: 'Outlet asal', cell: r => r.outletName },
  { id: 'warehouse', header: 'Gudang tujuan', cell: r => r.warehouseName },
  { id: 'status', header: 'Status', cell: r => <StatusBadge map={STORE_RETURN_STATUS} value={r.status} /> },
  { id: 'lines', header: 'Baris', align: 'right', cell: r => r.lineCount },
  { id: 'qty', header: 'Unit', align: 'right', cell: r => r.totalQty },
  { id: 'created', header: 'Dibuat', align: 'right', cell: r => fmtDateTime(r.createdAt) },
]
const INCOMING: Column<StoreReturn>[] = [
  ...COLUMNS.filter(c => c.id !== 'created' && c.id !== 'status'),
  { id: 'sent', header: 'Dikirim', align: 'right', cell: r => fmtDateTime(r.sentAt) },
]

function StoreReturnList({ onCreate, onOpen, canRequest }: { canRequest: boolean; onCreate: () => void; onOpen: (id: string) => void }) {
  const { user } = useAuth()
  const { outletId, allowCombined, activeOutletName } = useOutlet()
  const [draft, setDraft] = useState<{ q: string; status: string } | null>(null)
  const canIncoming = canCheckInReturns(user as unknown as NavUser | null)
  // Raising a Retur needs one outlet (X-Outlet-Id); the combined view has none, and the server answers 400.
  const needsOutlet = allowCombined && !outletId
  const [state, setState] = useListState(STORE_RETURN_LIST_SCHEMA)
  const tab = canIncoming ? storeReturnTabOf(state.tab) : 'outlet'
  const incoming = tab === 'masuk'
  const scope = incoming ? 'all' : outletId
  const status = incoming ? '' : storeReturnStatusOf(state.status)
  const page = storeReturnPageOf(state.hal)
  const pageSize = storeReturnSizeOf(state.per)

  const q = usePolledQuery(
    () => api.listStoreReturns({ ...(incoming ? { status: 'sent', outletId: 'all' } : status ? { status } : {}), ...(state.q ? { q: state.q } : {}), page, limit: pageSize }),
    [status, state.q, page, pageSize, tab, scope],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const shownTotal = useLastKnown(q.data ? total : undefined, `${status}|${state.q}|${tab}|${scope}`, q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  useResetPageOnChange(scope, page, () => setState({ hal: 1 }, { replace: true }))
  usePastEndRedirect(q, page, rows.length, totalPages, hal => setState({ hal }, { replace: true }))
  const scopeLabel = incoming || (allowCombined && !outletId) ? 'Semua outlet' : activeOutletName

  const activeCount = (status ? 1 : 0) + (state.q ? 1 : 0)

  return (
    <div className="bo-worklist stock-doc-page ret-page p-4 space-y-5">
      <PageHeader
        title="Retur ke Gudang"
        meta={[shownTotal === undefined ? null : countLabel(shownTotal, 'retur'), scopeLabel].filter(Boolean).join(' · ')}
        actions={
          tab === 'outlet' && canRequest ? (
            <Button
              onClick={onCreate}
              disabled={needsOutlet}
              title={needsOutlet ? 'Pilih outlet dulu' : undefined}
              aria-describedby={needsOutlet ? NEEDS_OUTLET_ID : undefined}
              icon={<Plus className="w-4 h-4" />}
            >
              Buat retur
            </Button>
          ) : undefined
        }
        tabs={
          canIncoming ? (
            <Tabs
              variant="underline" value={tab} onChange={(next) => setState({ tab: next, status: '', q: '', hal: 1 })} label="Retur ke Gudang"
              tabs={[{ id: 'outlet', label: 'Retur outlet' }, { id: 'masuk', label: 'Retur masuk' }]}
            />
          ) : undefined
        }
      />
      {incoming && <MessageStrip tone="info">Retur yang sudah dikirim dan menunggu diterima gudang.</MessageStrip>}
      {!incoming && canRequest && needsOutlet && (
        <MessageStrip tone="info" id={NEEDS_OUTLET_ID}>
          Pilih satu outlet di kanan atas untuk membuat retur baru.
        </MessageStrip>
      )}
      {draft === null ? (
        <div className="stock-doc-status">
          <FilterBar onReset={() => setState({ status: '', q: '', hal: 1 })} activeCount={activeCount}>
            <FilterBar.Search labelPosition="above" label="Cari nomor retur" value={state.q} onChange={v => setState({ q: v, hal: 1 }, { replace: true })} placeholder="RT-…" />
            {!incoming && <FilterBar.Select labelPosition="above" label="Status" value={status} onChange={v => setState({ status: v, hal: 1 })} options={STATUS_OPTIONS} />}
          </FilterBar>
        </div>
      ) : (
        <SlideOver open docked dirty={false} title="Filter retur" onClose={() => setDraft(null)}
          footer={<SlideOver.Footer>
            <Button variant="ghost" onClick={() => setDraft({ status: '', q: '' })}>Atur ulang</Button>
            <Button onClick={() => { setState({ ...draft, q: draft.q.trim(), hal: 1 }); setDraft(null) }}>Terapkan</Button>
          </SlideOver.Footer>}>
          <div className="space-y-4">
            <Input label="Cari nomor retur" placeholder="RT-…" value={draft.q} onChange={e => setDraft({ ...draft, q: e.target.value })} />
            {!incoming && <Select label="Status" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}>
              {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>}
          </div>
        </SlideOver>
      )}
      <div className="stock-doc-mobile-filter">
        <span className="text-sm text-ink-700">{[incoming ? 'Dikirim' : STATUS_OPTIONS.find(o => o.value === status)?.label, state.q].filter(Boolean).join(' · ')}</span>
        <Button variant="secondary" icon={<ListFilter size={16} aria-hidden />} onClick={() => setDraft({ status, q: state.q })}>Filter ({activeCount})</Button>
      </div>
      <DataTable
        caption={incoming ? 'Retur menunggu diterima di gudang' : 'Daftar retur ke gudang'}
        title={incoming ? 'Retur masuk' : 'Retur outlet'}
        titleCount={shownTotal}
        columns={incoming ? INCOMING : COLUMNS}
        rows={rows}
        rowKey={r => r.id}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={r => onOpen(r.id)}
        empty={<EmptyState icon={<Undo2 />} title={activeCount ? 'Tidak ada retur yang cocok dengan filter.' : incoming ? 'Tidak ada retur yang menunggu diterima.' : 'Belum ada retur.'}
          subtitle={activeCount ? 'Ganti atau atur ulang filter untuk melihat retur lain.' : incoming ? 'Retur muncul di sini setelah dikirim oleh outlet.' : 'Retur dari outlet muncul di sini setelah dibuat.'} />}
        footer={
          <Pagination
            page={page} totalPages={totalPages} total={total} onChange={hal => setState({ hal })}
            pageSize={pageSize} onPageSizeChange={per => setState({ per, hal: 1 })} pageSizes={[...STORE_RETURN_PAGE_SIZES]}
          />
        }
      />
    </div>
  )
}
