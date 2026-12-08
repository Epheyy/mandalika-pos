import { useEffect, useState } from 'react'
import type { Outlet, SyncReviewItem, SyncReviewItemList } from '@mandalika/api'
import { ClipboardCheck } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { Card } from '../../ui/Card'
import { ListTitle } from '../../ui/ListTitle'
import { MessageStrip } from '../../ui/MessageStrip'
import { countLabel, formatCount } from '../../lib/countLabel'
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
import { FilterBar } from '../../ui/FilterBar'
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

// Terbuka / Selesai live in the path, and a tab switch drops the query, so these filters belong to one tab.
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
  const page = Math.max(1, Math.floor(state.hal))
  // Switching Terbuka/Selesai keeps the outlet and reason filters but starts again on page 1.
  const setStatus = (next: Status) => {
    const slug = slugForTab(tabsOf<Status>('syncReview'), next)
    if (slug === undefined) return
    void navigate(buildHash([routeById('syncReview')?.path ?? 'tinjauan-sinkron', slug], { outlet: outletId, alasan: reviewCode }))
  }
  // The opened row remembers which list it came from, so Back/Forward between Terbuka and Selesai never shows it on the other.
  const [opened, setOpened] = useState<{ item: SyncReviewItem; status: Status } | null>(null)
  // Back/Forward to the other list drops the open row (reset during render, no effect needed).
  if (opened && opened.status !== status) setOpened(null)
  const selected = opened?.item ?? null
  const setSelected = (item: SyncReviewItem | null) => setOpened(item ? { item, status } : null)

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
    if (shouldStepBack({ loading: q.loading || q.data?.meta?.page !== page, error: q.error, rowCount: rows.length, page })) setState({ hal: page - 1 }, { replace: true })
  }, [q.loading, q.error, q.data, rows.length, page, setState])

  return (
    <div className="p-6 space-y-5">
      <PageHeader title="Tinjauan Sinkron" meta={openCount === undefined ? undefined : countLabel(openCount, 'item terbuka')}
        tabs={
          <Tabs<Status> variant="underline" label="Status tinjauan" value={status} onChange={(v) => setStatus(v)}
            tabs={[{ id: 'open', label: openCount === undefined ? 'Terbuka' : `Terbuka (${formatCount(openCount)})` }, { id: 'resolved', label: 'Selesai' }]} />
        } />
      <MessageStrip tone="info">
        Item sinkron yang ditolak server dari semua tablet. Perbaiki secara manual bila perlu, lalu tandai selesai.
        {(outletId || reviewCode) && <> Angka di tab Terbuka menghitung semua item, tanpa filter.</>}
      </MessageStrip>
      <FilterBar
        onReset={() => setState({ outlet: '', alasan: '', hal: 1 })}
        activeCount={(outletId ? 1 : 0) + (reviewCode ? 1 : 0)}
      >
        <FilterBar.Select labelPosition="above" label="Outlet" value={outletId} onChange={(v) => setState({ outlet: v, hal: 1 })}
          options={[{ value: '', label: 'Semua outlet' }, ...(outletsQ.data ?? []).map((o) => ({ value: o.id, label: o.name }))]} />
        <FilterBar.Select labelPosition="above" label="Alasan" value={reviewCode} onChange={(v) => setState({ alasan: v, hal: 1 })}
          options={REASON_FILTERS.map((r) => ({ value: r.id, label: r.label }))} />
      </FilterBar>
      {q.error && <p role="alert" className="text-sm text-danger">{q.error}</p>}
      <Card className="overflow-clip">
        <ListTitle title={status === 'open' ? 'Item terbuka' : 'Item selesai'} count={shownTotal} className="border-b border-paper-2" />
        {q.loading && rows.length === 0 ? (
          <TableSkeleton />
        ) : rows.length === 0 ? (
          q.error ? null : <EmptyState icon={<ClipboardCheck />} title={status === 'open' ? 'Tidak ada item terbuka' : 'Belum ada item selesai'}
            subtitle={status === 'open' ? 'Item yang ditolak server dari tablet akan muncul di sini.' : 'Item yang sudah ditandai selesai akan muncul di sini.'} />
        ) : (
          <ul className="divide-y divide-paper-2">
            {rows.map((it) => <ReviewListRow key={it.idempotencyKey} item={it} onOpen={() => setSelected(it)} />)}
          </ul>
        )}
      </Card>
      <Pagination page={page} totalPages={totalPages} total={total} onChange={(p) => setState({ hal: p })}
        pageSize={pageSize} onPageSizeChange={(s) => setState({ per: s, hal: 1 })} />
      <SyncReviewDetail item={selected} onClose={() => setSelected(null)}
        onResolved={() => { setSelected(null); void q.refetch() }} />
    </div>
  )
}

function ReviewListRow({ item, onOpen }: { item: SyncReviewItem; onOpen: () => void }) {
  const movedFrom = item.capturedOutletName && item.capturedOutletId !== item.outletId ? item.capturedOutletName : null
  return (
    <li>
      <button type="button" onClick={onOpen} className="w-full text-left px-5 py-4 hover:bg-paper-1 focus-visible:bg-paper-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold text-ink-900 text-sm">
            {typeLabel(item.type)} · <span className="font-normal text-ink-700">{reasonLabel(item.reviewCode)}</span>
          </p>
          {!item.resolvedAt && <StatusBadge tone="warn" label="Perlu Ditinjau" />}
        </div>
        <p className="text-xs text-ink-700">
          {item.outletName}{movedFrom ? ` (dibuat di ${movedFrom})` : ''}
          {item.ownerName ? ` · ${item.ownerName}` : ''}
          {' · '}{fmtWib(item.clientCreatedAt)} (menurut tablet)
        </p>
        {item.resolvedAt ? (
          <p className="text-xs text-ok">Selesai oleh {item.resolvedByName ?? '—'} · {fmtWib(item.resolvedAt)} · {item.resolutionNote}</p>
        ) : isStale(item.lastReportedAt) ? (
          <p className="text-xs text-warn-strong">tablet belum terhubung sejak {fmtWib(item.lastReportedAt)}</p>
        ) : null}
      </button>
    </li>
  )
}
