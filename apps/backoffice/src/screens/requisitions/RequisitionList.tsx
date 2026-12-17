import '../stockDocument.css'
import { usePastEndRedirect } from '../../lib/pastEndRedirect'
import { useResetPageOnChange } from '../../lib/useResetPageOnChange'
import { SlideOver } from '../../ui/SlideOver'
import { Select } from '../../ui/Field'
import { useEffect, useRef, useState } from 'react'
import type { StockRequisition } from '@mandalika/api'
import { ArrowLeft, ClipboardList, ListFilter, Plus } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useActiveOutletId, useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { useLastKnown } from '../../lib/useLastKnown'
import { TableSkeleton } from '../../components/Skeleton'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { FilterBar } from '../../ui/FilterBar'
import { MessageStrip } from '../../ui/MessageStrip'
import { PageHeader } from '../../ui/PageHeader'
import { Pagination } from '../../ui/Pagination'
import { countLabel } from '../../lib/countLabel'
import { backOrNavigate, navigate } from '../../lib/router/navigate'
import { useListState } from '../../lib/router/useListState'
import { useRoute } from '../../lib/router/useRoute'
import { RequisitionDetail } from './RequisitionDetail'
import { RequisitionForm } from './RequisitionForm'
import { REQUISITION_STATUS, fmtDate } from './requisitionStatus'
import {
  REQUISITION_LIST_SCHEMA,
  REQUISITION_PAGE_SIZES,
  isRequisitionListPath,
  requisitionHash,
  requisitionPageOf,
  requisitionSizeOf,
  requisitionStatusOf,
  requisitionViewFromPath,
} from './requisitionRoute'

/** Permintaan Barang screen. Outlet staff see their own outlet's requests; the warehouse sees every submitted one. */
export default function Requisitions() {
  // The view lives in the path: #/permintaan-barang, /baru, /<id>, /<id>/ubah.
  const { user } = useAuth()
  const canRequest = user?.role === 'admin' || user?.permissions?.includes('request_stock')
  const view = requisitionViewFromPath(useRoute().path)
  const go = (to: Parameters<typeof requisitionHash>[0], replace = false) => void navigate(requisitionHash(to), { replace })
  // "Kembali" steps back to the list as it was (filters and page are in its URL); a pasted link has no such entry.
  const toList = () => void backOrNavigate(requisitionHash({ kind: 'list' }), isRequisitionListPath)
  // A saved new request replaces its own entry, so Back does not return to a form that is already submitted.
  const saved = (id: string) => go({ kind: 'detail', id }, true)
  // Leaving the edit form (saved, cancelled, or not editable after all) steps back to the detail it was opened from,
  // so the history keeps one entry for it; a pasted link to the form has no such entry and replaces itself with it.
  const leaveEdit = (id: string) => {
    const isDetail = (path: readonly string[]) => {
      const v = requisitionViewFromPath(path)
      return v.kind === 'detail' && v.id === id
    }
    void backOrNavigate(requisitionHash({ kind: 'detail', id }), isDetail, { replace: true })
  }
  if (view.kind === 'create' && canRequest) {
    return <div className="bo-worklist stock-doc-page p-4"><RequisitionForm onCancel={toList} onSaved={saved} /></div>
  }
  if (view.kind === 'edit' && canRequest) {
    return <div className="bo-worklist stock-doc-page p-4"><RequisitionEdit key={view.id} id={view.id} onBack={() => leaveEdit(view.id)} onSaved={leaveEdit} /></div>
  }
  if (view.kind === 'detail' || view.kind === 'edit') {
    return <div className="bo-worklist stock-doc-page p-4"><RequisitionDetail key={view.id} id={view.id} onBack={toList} onEdit={(pb) => go({ kind: 'edit', id: pb.id })} /></div>
  }
  return <RequisitionList onCreate={() => go({ kind: 'create' })} onOpen={(id) => go({ kind: 'detail', id })} />
}

interface RequisitionEditProps {
  id: string
  onBack: () => void
  onSaved: (id: string) => void
}

/** The edit form for a draft, loaded by id so a reload or a pasted link lands on it. */
function RequisitionEdit({ id, onBack, onSaved }: RequisitionEditProps) {
  // Loaded once: the form seeds its fields from the draft, and a poll must not re-seed what the user is typing.
  const q = usePolledQuery<StockRequisition>(() => api.getRequisition(id), [id], 24 * 3600 * 1000)
  const activeOutlet = useActiveOutletId()
  const [openedFor] = useState(activeOutlet)
  const pb = q.data
  // Only the requesting outlet edits a draft (the Ubah button's own gate). A pasted link to anything else shows the detail.
  const mayEdit = !!pb && pb.status === 'draft' && openedFor === pb.outletId
  const bounced = useRef(false)
  useEffect(() => {
    if (!pb || mayEdit || bounced.current) return
    bounced.current = true
    onBack()
  }, [pb, mayEdit, onBack])
  if (!pb || !mayEdit) {
    return (
      <div className="space-y-5">
        <PageHeader title="Permintaan Barang" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>} />
        <Card className="p-8">{q.error ? <MessageStrip tone="error">Draf gagal dimuat. <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip> : <TableSkeleton />}</Card>
      </div>
    )
  }
  return <RequisitionForm draft={pb} onCancel={onBack} onSaved={onSaved} />
}

interface RequisitionListProps {
  onCreate: () => void
  onOpen: (id: string) => void
}

const LIST_COLUMNS: Column<StockRequisition>[] = [
  { id: 'number', header: 'Permintaan', cell: r => <span className="font-semibold text-brand-strong">{r.number}</span> },
  { id: 'outlet', header: 'Outlet', cell: r => <>{r.outletName ?? '—'}<span className="block text-xs text-ink-700">{r.requestedByName}</span></> },
  { id: 'status', header: 'Status', cell: r => <Badge tone={REQUISITION_STATUS[r.status].tone}>{REQUISITION_STATUS[r.status].label}</Badge> },
  { id: 'needed', header: 'Dibutuhkan', align: 'right', cell: r => fmtDate(r.neededBy) },
  { id: 'warehouse', header: 'Gudang sumber', cell: r => r.warehouseName ?? '—' },
  { id: 'transfer', header: 'Transfer', cell: r => r.transfer ? (
    <>{r.transfer.transferNo}{r.transfer.status === 'cancelled' && <span className="block text-xs text-danger">Dibatalkan</span>}</>
  ) : '—' },
]

const STATUS_OPTIONS = [{ value: '', label: 'Semua status' }, ...Object.entries(REQUISITION_STATUS).map(([value, v]) => ({ value, label: v.label }))]

const NEEDS_OUTLET_ID = 'requisition-needs-outlet'

function RequisitionList({ onCreate, onOpen }: RequisitionListProps) {
  const { user } = useAuth()
  const { outletId, allowCombined, activeOutletName } = useOutlet()
  const isAdmin = user?.role === 'admin'
  const canRequest = isAdmin || (user?.permissions ?? []).includes('request_stock')
  // Whoever sees the combined view raises a PB for one outlet at a time (X-Outlet-Id); without one the server answers 400.
  const needsOutlet = allowCombined && !outletId
  const warehouse = isAdmin || user?.permissions?.includes('manage_inventory')
  const [mobileStatus, setMobileStatus] = useState<string | null>(null)
  // Status, page and page size are URL state (#/permintaan-barang?status=&hal=&per=).
  const [state, setState] = useListState(REQUISITION_LIST_SCHEMA)
  const status = requisitionStatusOf(state.status)
  const page = requisitionPageOf(state.hal)
  const pageSize = requisitionSizeOf(state.per)

  const q = usePolledQuery(
    () => api.listRequisitions({ ...(status ? { status } : {}), page, limit: pageSize }),
    [status, page, pageSize, outletId],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const shownTotal = useLastKnown(q.data ? total : undefined, `${status}|${outletId}`, q.data)

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  useResetPageOnChange(outletId, page, () => setState({ hal: 1 }, { replace: true }))
  usePastEndRedirect(q, page, rows.length, totalPages, hal => setState({ hal }, { replace: true }))
  const changeStatus = (value: string) => setState({ status: value, hal: 1 })

  return (
    <div className="bo-worklist stock-doc-page p-4 space-y-5">
      <PageHeader
        title="Permintaan Barang"
        meta={shownTotal === undefined ? undefined : countLabel(shownTotal, 'permintaan') + (warehouse
          ? ' · Semua outlet' + (activeOutletName ? ` · Draf ${activeOutletName}` : '')
          : activeOutletName ? ' · ' + activeOutletName : '')}
        actions={canRequest ? (
          <Button
            onClick={onCreate}
            disabled={needsOutlet}
            title={needsOutlet ? 'Pilih outlet dulu' : undefined}
            aria-describedby={needsOutlet ? NEEDS_OUTLET_ID : undefined}
            icon={<Plus className="w-4 h-4" />}
          >
            Permintaan baru
          </Button>
        ) : undefined}
      />
      {canRequest && needsOutlet && (
        <MessageStrip tone="info" id={NEEDS_OUTLET_ID}>
          Pilih satu outlet di kanan atas untuk membuat permintaan baru.
        </MessageStrip>
      )}
      {mobileStatus === null ? (
        <div className="stock-doc-status">
          <FilterBar onReset={() => changeStatus('')} activeCount={status ? 1 : 0}>
            <FilterBar.Select labelPosition="above" label="Status" value={status} onChange={changeStatus} options={STATUS_OPTIONS} />
          </FilterBar>
        </div>
      ) : (
        <SlideOver open docked dirty={false} title="Filter permintaan" onClose={() => setMobileStatus(null)}
          footer={<SlideOver.Footer>
            <Button variant="ghost" onClick={() => setMobileStatus('')}>Atur ulang</Button>
            <Button onClick={() => { changeStatus(mobileStatus); setMobileStatus(null) }}>Terapkan</Button>
          </SlideOver.Footer>}>
          <Select label="Status" value={mobileStatus} onChange={e => setMobileStatus(e.target.value)}>
            {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </SlideOver>
      )}
      <div className="stock-doc-mobile-filter">
        <span className="text-sm text-ink-700">{STATUS_OPTIONS.find(o => o.value === status)?.label}</span>
        <Button variant="secondary" icon={<ListFilter size={16} aria-hidden />} onClick={() => setMobileStatus(status)}>Filter ({status ? 1 : 0})</Button>
      </div>
      <DataTable
        caption="Daftar permintaan barang"
        title="Daftar permintaan"
        titleCount={shownTotal}
        titleActions={<span className="text-xs text-ink-700">Terbaru dahulu</span>}
        columns={LIST_COLUMNS}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.loading}
        error={q.error ? `Daftar permintaan gagal dimuat: ${q.error}` : null}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => onOpen(r.id)}
        empty={<EmptyState icon={<ClipboardList />} title={status ? 'Tidak ada permintaan dengan status ini' : 'Belum ada permintaan barang'}
            subtitle={status ? 'Ganti atau atur ulang filter status untuk melihat permintaan lain.' : canRequest ? 'Buat permintaan baru agar gudang bisa menyiapkan barang untuk outlet.' : 'Permintaan dari outlet muncul di sini setelah dikirim.'} />}
        footer={
          <Pagination
            page={page} totalPages={totalPages} total={total} onChange={(hal) => setState({ hal })}
            pageSize={pageSize} onPageSizeChange={(per) => setState({ per, hal: 1 })} pageSizes={[...REQUISITION_PAGE_SIZES]}
          />
        }
      />
    </div>
  )
}
