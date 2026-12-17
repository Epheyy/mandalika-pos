import { useEffect, useState } from 'react'
import type { Outlet, SyncReviewItem, SyncReviewItemList, SyncReviewResolution } from '@mandalika/api'
import { ClipboardCheck } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { ReviewQueueFilters } from '../ReviewQueueFilters'
import './syncReview.css'
import { MessageStrip } from '../../ui/MessageStrip'
import { formatCount } from '../../lib/countLabel'
import { useLastKnown } from '../../lib/useLastKnown'

import { EmptyState } from '../../ui/EmptyState'
import { PageHeader } from '../../ui/PageHeader'
import { Tabs } from '../../ui/Tabs'
import { buildHash } from '../../lib/router/hash'
import { navigate } from '../../lib/router/navigate'
import { routeById, tabsOf } from '../../lib/router/routes'
import { slugForTab } from '../../lib/router/tabs'
import { useScreenTabs } from '../../lib/router/useScreenTabs'
import { useListState, type ListSchema } from '../../lib/router/useListState'
import { Pagination } from '../../ui/Pagination'
import { StatusBadge } from '../../ui/StatusBadge'
import { REASON_FILTERS, fmtWib, isStale, outletOf, reasonFilterOf, reasonLabel, shouldStepBack, typeLabel } from './reviewLabels'
import { SyncReviewDetail } from './SyncReviewDetail'

type Status = 'open' | 'resolved'

interface ReviewListState {
  outlet: string
  alasan: string
  hal: number
  per: number
  [key: string]: string | number
}

// Status is a path segment. Outlet, reason and page size follow the user across tabs.
const LIST_SCHEMA: ListSchema<ReviewListState> = {
  outlet: { key: 'outlet', default: '' },
  alasan: { key: 'alasan', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: 25 },
}

const PAGE_SIZES = [25, 50, 100]

export default function SyncReview() {
  // Terbuka / Selesai live in the path (#/tinjauan-sinkron/selesai); a bare #/tinjauan-sinkron is Terbuka.
  const { tab: routedStatus } = useScreenTabs<Status>('syncReview', null)
  const status: Status = routedStatus ?? 'open'
  const [state, setState] = useListState(LIST_SCHEMA)
  const outletId = outletOf(state.outlet)
  const reviewCode = reasonFilterOf(state.alasan)
  const pageSize = PAGE_SIZES.includes(state.per) ? state.per : LIST_SCHEMA.per.default
  const page = Number.isSafeInteger(state.hal) && state.hal > 0 ? state.hal : 1
  const [notice, setNotice] = useState<{ result: SyncReviewResolution; different: boolean } | null>(null)
  // Switching Terbuka/Selesai keeps the outlet and reason filters but starts again on page 1.
  const setStatus = (next: Status) => {
    const slug = slugForTab(tabsOf<Status>('syncReview'), next)
    if (slug === undefined) return
    void navigate(buildHash([routeById('syncReview')?.path ?? 'tinjauan-sinkron', slug], { outlet: outletId, alasan: reviewCode, per: pageSize === 25 ? undefined : pageSize }))
  }
  // A detail belongs to its original page, including browser Back/Forward.
  const scope = [status, outletId, reviewCode, page, pageSize].join('|')
  const [opened, setOpened] = useState<{ item: SyncReviewItem; scope: string } | null>(null)
  if (opened && opened.scope !== scope) setOpened(null)
  const selected = opened?.item

  const q = usePolledQuery<SyncReviewItemList>(
    () => api.listSyncReviewItems({ status, page, limit: pageSize, outletId, reviewCode }),
    [status, page, pageSize, outletId, reviewCode],
    60_000,
  )
  const outletsQ = usePolledQuery<Outlet[]>(() => api.listOutlets(), [], 300_000)
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const openNow = q.data?.openCount
  // Kept across page / size changes. The Terbuka count ignores the filters; the list total follows them.
  const openCount = useLastKnown(openNow, '', q.data)
  const shownTotal = useLastKnown(q.data ? total : undefined, `${status}|${outletId}|${reviewCode}`, q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // Resolving the last row on a later page (here or by another user) leaves it empty.
  useEffect(() => {
    if (!selected && shouldStepBack({ loading: q.loading || q.data?.meta?.page !== page, error: q.error, rowCount: rows.length, page })) setState({ hal: page - 1 }, { replace: true })
  }, [q.loading, q.error, q.data, rows.length, page, setState, selected])

  const resolved = status === 'resolved'
  const filterActive = !!outletId || !!reviewCode
  const outlets = [{ value: '', label: 'Semua outlet' }, ...(outletsQ.data ?? []).map(o => ({ value: o.id, label: o.name }))]
  if (outletId && !outlets.some(o => o.value === outletId)) outlets.push({ value: outletId, label: 'Outlet terpilih' })
  const current = selected && rows.find(row => row.idempotencyKey === selected.idempotencyKey)
  const title = resolved ? 'Item selesai' : 'Item terbuka'

  return (
    <div className="bo-worklist review-queue sync-review p-4 space-y-5">
      <PageHeader title="Tinjauan Sinkron"
        tabs={<Tabs<Status> variant="underline" label="Status tinjauan" value={status} onChange={setStatus}
          tabs={[{ id: 'open', label: openCount === undefined ? 'Terbuka' : `Terbuka (${formatCount(openCount)})` }, { id: 'resolved', label: 'Selesai' }]} />}
      />
      {notice && (
        <MessageStrip tone={notice.different ? 'warning' : 'success'} onClose={() => setNotice(null)}>
          {notice.different ? 'Item sudah diselesaikan sebelumnya. Catatan pertama tetap digunakan.' : 'Item ditandai selesai.'}
          {' '}{notice.result.resolvedByName || '—'} · {fmtWib(notice.result.resolvedAt)} WIB
          {notice.different && <p className="mt-1 whitespace-pre-wrap">{notice.result.note}</p>}
        </MessageStrip>
      )}
      <MessageStrip tone="info">
        {resolved ? 'Buka item untuk melihat catatan penyelesaian dan petugas yang meninjaunya.'
          : 'Periksa item yang ditolak server. Lakukan perbaikan yang diperlukan sebelum menandai item selesai.'}
        {filterActive && ' Angka di tab Terbuka mencakup semua outlet dan alasan.'}
      </MessageStrip>
      {outletsQ.error && <MessageStrip tone="error">
        Daftar outlet gagal dimuat. <Button variant="secondary" onClick={() => void outletsQ.refetch()}>Coba lagi</Button>
      </MessageStrip>}
      <ReviewQueueFilters key={scope} title="Filter tinjauan" outlet={outletId} outlets={outlets}
        label="Alasan" value={reviewCode} options={REASONS} onApply={(outlet, alasan) => setState({ outlet, alasan, hal: 1 })} />
      <DataTable caption={title} title={title} titleCount={shownTotal}
        titleActions={<span className="text-xs text-ink-700">{resolved ? 'Terbaru dahulu' : 'Terlama dahulu'} · WIB</span>}
        columns={resolved ? RESOLVED_COLUMNS : OPEN_COLUMNS} rows={rows} rowKey={it => it.idempotencyKey}
        loading={q.loading} error={q.error ? 'Daftar tinjauan gagal dimuat.' : null} onRetry={() => void q.refetch()}
        onRowClick={item => { setNotice(null); setOpened({ item, scope }) }} selectedKey={selected?.idempotencyKey}
        empty={<EmptyState icon={<ClipboardCheck />}
          title={filterActive ? 'Tidak ada item yang cocok dengan filter' : resolved ? 'Belum ada item selesai' : 'Tidak ada item terbuka'}
          subtitle={filterActive ? 'Ganti outlet atau alasan untuk melihat item lain.' : resolved
            ? 'Item yang sudah ditandai selesai akan muncul di sini.' : 'Item yang ditolak server dari tablet akan muncul di sini.'}
          action={filterActive ? <Button variant="secondary" onClick={() => setState({ outlet: '', alasan: '', hal: 1 })}>Atur ulang filter</Button> : undefined} />}
        footer={<Pagination page={page} totalPages={totalPages} total={total} onChange={hal => setState({ hal })}
          pageSize={pageSize} pageSizes={PAGE_SIZES} onPageSizeChange={per => setState({ per, hal: 1 })} />}
      />
      {selected && <SyncReviewDetail key={selected.idempotencyKey} item={selected} current={current}
        loadError={!!q.error} onRetry={() => void q.refetch()} onClose={() => setOpened(null)}
        onResolved={(result, note) => {
          setNotice({ result, different: result.note !== note })
          setOpened(null)
          void q.refetch()
        }} />}
    </div>
  )
}

const REASONS = REASON_FILTERS.map(r => ({ value: r.id, label: r.label }))

const COMMON: Column<SyncReviewItem>[] = [
  { id: 'type', header: 'Aktivitas', cell: it => {
    const reference = it.payload?.orderNumber ?? it.payload?.transferId
    return (
      <span className="block font-semibold text-brand-strong">
        {typeLabel(it.type)}
        {typeof reference === 'string' && <span className="block text-xs font-normal text-ink-700">{reference}</span>}
      </span>
    )
  } },
  { id: 'outlet', header: 'Outlet', cell: it => (
    <>{it.outletName}
      {it.capturedOutletName && it.capturedOutletId !== it.outletId &&
        <span className="block text-xs text-ink-700">Dibuat di {it.capturedOutletName}</span>}
    </>
  ) },
  { id: 'reason', header: 'Alasan', cell: it => (
    <div className="space-y-1">
      <p>{reasonLabel(it.reviewCode)}</p>
      {it.appliedOnServer && <StatusBadge tone="ok" label="Sudah masuk ke server" />}
    </div>
  ) },
]

const OPEN_COLUMNS: Column<SyncReviewItem>[] = [
  ...COMMON,
  { id: 'owner', header: 'Kasir', cell: it => it.ownerName || '—' },
  { id: 'created', header: 'Dibuat di tablet', align: 'right', cell: it => fmtWib(it.clientCreatedAt) },
  { id: 'last', header: 'Laporan terakhir', align: 'right', cell: it => (
    <div className="space-y-1">
      <p>{fmtWib(it.lastReportedAt)}</p>
      {isStale(it.lastReportedAt) && <StatusBadge tone="warn" label="Lebih dari 3 hari" />}
    </div>
  ) },
]

const RESOLVED_COLUMNS: Column<SyncReviewItem>[] = [
  ...COMMON,
  { id: 'by', header: 'Diselesaikan oleh', cell: it => it.resolvedByName || '—' },
  { id: 'note', header: 'Catatan', cell: it => <span className="line-clamp-2">{it.resolutionNote || '—'}</span> },
  { id: 'time', header: 'Selesai pada', align: 'right', cell: it => fmtWib(it.resolvedAt) },
]
