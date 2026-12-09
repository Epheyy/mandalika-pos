import { useEffect, useRef, useState } from 'react'
import type { StoreReturn } from '@mandalika/api'
import { ArrowLeft, Plus, Undo2 } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useOutlet } from '../../outlet'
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
import { useActiveOutletId } from '../../outlet'
import { StoreReturnDetail } from './StoreReturnDetail'
import { StoreReturnEditor } from './StoreReturnEditor'
import { StoreReturnIncoming } from './StoreReturnIncoming'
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
  if (view.kind === 'create') return <div className="p-6"><StoreReturnEditor onCancel={toList} onSaved={saved} /></div>
  if (view.kind === 'edit') return <div className="p-6"><StoreReturnEdit id={view.id} onBack={() => leaveEdit(view.id)} onSaved={leaveEdit} /></div>
  if (view.kind === 'detail') {
    return <div className="p-6"><StoreReturnDetail id={view.id} onBack={toList} onEdit={(r) => go({ kind: 'edit', id: r.id })} /></div>
  }
  return <StoreReturnList onCreate={() => go({ kind: 'create' })} onOpen={(id) => go({ kind: 'detail', id })} />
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
  const r = q.data
  const mayEdit = !!r && r.status === 'draft' && activeOutlet === r.outletId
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
        <Card className="p-8">{q.error ? <p className="text-sm text-danger">{q.error}</p> : <TableSkeleton />}</Card>
      </div>
    )
  }
  return <StoreReturnEditor draft={r} onCancel={onBack} onSaved={onSaved} />
}

const NEEDS_OUTLET_ID = 'store-return-needs-outlet'

const COLUMNS: Column<StoreReturn>[] = [
  { id: 'number', header: 'Nomor', nowrap: true, cell: (r) => <span className="font-mono text-sm text-ink-900">{r.number}</span> },
  { id: 'outlet', header: 'Outlet', cell: (r) => <span className="text-sm text-ink-700">{r.outletName}</span> },
  { id: 'warehouse', header: 'Gudang', cell: (r) => <span className="text-sm text-ink-700">{r.warehouseName}</span> },
  { id: 'status', header: 'Status', cell: (r) => <StatusBadge map={STORE_RETURN_STATUS} value={r.status} /> },
  { id: 'lines', header: 'Baris', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.lineCount}</span> },
  { id: 'qty', header: 'Jumlah', align: 'right', cell: (r) => <span className="text-sm text-ink-700">{r.totalQty}</span> },
  { id: 'created', header: 'Dibuat', nowrap: true, cell: (r) => <span className="text-sm text-ink-700">{fmtDateTime(r.createdAt)}</span> },
]

function StoreReturnList({ onCreate, onOpen }: { onCreate: () => void; onOpen: (id: string) => void }) {
  const { user } = useAuth()
  const { outletId, allowCombined } = useOutlet()
  const isAdmin = user?.role === 'admin'
  const canRequest = isAdmin || (user?.permissions ?? []).includes('request_stock')
  const canIncoming = canCheckInReturns(user as unknown as NavUser | null)
  // Raising a Retur needs one outlet (X-Outlet-Id); the combined view has none, and the server answers 400.
  const needsOutlet = allowCombined && !outletId
  const [state, setState] = useListState(STORE_RETURN_LIST_SCHEMA)
  // Retur masuk reports its own total so the header count follows the active tab.
  const [incomingTotal, setIncomingTotal] = useState<number | undefined>(undefined)
  const tab = canIncoming ? storeReturnTabOf(state.tab) : 'outlet'
  const status = storeReturnStatusOf(state.status)
  const page = storeReturnPageOf(state.hal)
  const pageSize = storeReturnSizeOf(state.per)

  const q = usePolledQuery(
    () => api.listStoreReturns({ ...(status ? { status } : {}), ...(state.q ? { q: state.q } : {}), page, limit: pageSize }),
    [status, state.q, page, pageSize, tab, outletId],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const shownTotal = useLastKnown(q.data ? total : undefined, `${status}|${state.q}|${tab}|${outletId}`, q.data)
  const headerTotal = tab === 'outlet' ? shownTotal : incomingTotal
  const activeCount = (status ? 1 : 0) + (state.q ? 1 : 0)

  return (
    <div className="p-6 space-y-5">
      <PageHeader
        title="Retur ke Gudang"
        meta={headerTotal === undefined ? undefined : countLabel(headerTotal, 'retur')}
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
      {tab === 'masuk' ? (
        <StoreReturnIncoming onOpen={onOpen} onTotal={setIncomingTotal} />
      ) : (
        <>
          {canRequest && needsOutlet && (
            <MessageStrip tone="info" id={NEEDS_OUTLET_ID}>
              Pilih satu outlet di kanan atas untuk membuat retur baru.
            </MessageStrip>
          )}
          <FilterBar onReset={() => setState({ status: '', q: '', hal: 1 })} activeCount={activeCount}>
            <FilterBar.Scope />
            <FilterBar.Search labelPosition="above" label="Cari nomor retur" value={state.q} onChange={(v) => setState({ q: v, hal: 1 }, { replace: true })} placeholder="RT-…" />
            <FilterBar.Select
              labelPosition="above"
              label="Status"
              value={status}
              onChange={(next) => setState({ status: next, hal: 1 })}
              options={[{ value: '', label: 'Semua status' }, ...Object.entries(STORE_RETURN_STATUS).map(([k, v]) => ({ value: k, label: v.label }))]}
            />
          </FilterBar>
          <DataTable
            caption="Daftar retur ke gudang"
            title="Retur outlet"
            titleCount={shownTotal}
            columns={COLUMNS}
            rows={rows}
            rowKey={(r) => r.id}
            loading={q.loading}
            error={q.error ? `Daftar retur gagal dimuat: ${q.error}` : null}
            onRetry={() => void q.refetch()}
            onRowClick={(r) => onOpen(r.id)}
            empty={<EmptyState icon={<Undo2 />} title={activeCount > 0 ? 'Tidak ada retur yang cocok dengan filter.' : 'Belum ada retur.'}
              subtitle={activeCount > 0 ? 'Ganti atau atur ulang filter untuk melihat retur lain.' : canRequest ? 'Buat retur untuk mengirim barang kembali ke gudang.' : 'Retur dari outlet muncul di sini setelah dibuat.'} />}
            footer={
              <Pagination
                page={page} totalPages={Math.max(1, Math.ceil(total / pageSize))} total={total} onChange={(hal) => setState({ hal })}
                pageSize={pageSize} onPageSizeChange={(per) => setState({ per, hal: 1 })} pageSizes={[...STORE_RETURN_PAGE_SIZES]}
              />
            }
          />
        </>
      )}
    </div>
  )
}
