import { useState } from 'react'
import type { SalesPerformanceRow, SalesRating } from '@mandalika/api'
import { Star } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { Link } from '../../lib/router/Link'
import { buildHash } from '../../lib/router/hash'
import { routeById } from '../../lib/router/routes'
import { Avatar } from '../../ui/Avatar'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { EmptyState } from '../../ui/EmptyState'
import { SlideOver } from '../../ui/SlideOver'
import { wrapMoney } from '../../ui/wrapMoney'
import { reportRangeLabel } from './chooserGroups'
import { ReportPager } from './ReportPager'
import { pageToClamp } from './reportFilters'
import {
  FLAG_HINT, RATINGS_PAGE_SIZE, avgText, isProblemTag, percentText, ratingFlags, ratingsParams,
  ratingsSalesmanFilter, ratingTagLabel, salesmanLabel, starShares,
} from './salesPerformance'

interface RatingsListProps {
  rows: readonly SalesRating[]
  tagLabels?: Readonly<Record<string, string>>
  loading: boolean
  error: string | null
  canViewOrders?: boolean
  flaggedOnly?: boolean
  onRetry?: () => void
}

export function RatingsList({ rows, tagLabels, loading, error, canViewOrders, flaggedOnly, onRetry }: RatingsListProps) {
  if (error) return <div role="alert" className="space-y-2 text-sm text-danger">
    <p>Gagal memuat penilaian. {error}</p>
    {onRetry && <Button variant="secondary" onClick={onRetry}>Coba lagi</Button>}
  </div>
  if (loading && !rows.length) return <p role="status">Memuat penilaian…</p>
  if (!rows.length) return <EmptyState icon={<Star />} title={flaggedOnly ? 'Tidak ada penilaian yang ditandai' : 'Belum ada penilaian pada periode ini'} />
  return (
    <ul className="divide-y divide-paper-2">
      {rows.map(r => (
        <li key={r.id} className="space-y-2 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1 font-semibold" aria-label={r.stars + ' bintang'}>
              {Array.from({ length: 5 }, (_, i) => <Star key={i} size={15} aria-hidden
                className={i < r.stars ? 'fill-current text-warn-strong' : 'text-ink-500'} />)}
              <span className="ml-1">{r.stars}/5</span>
            </span>
            {canViewOrders ? (
              <Link to={buildHash([routeById('reports')?.path ?? 'laporan', 'transaksi'], { q: r.orderNumber })}
                className="inline-flex min-h-11 items-center font-medium text-brand-strong underline lg:min-h-6">
                {r.orderNumber}
              </Link>
            ) : <span className="font-medium">{r.orderNumber}</span>}
          </div>
          <p className="text-[13px] text-ink-700">
            {r.outletName && r.outletName + ' · '}<time dateTime={r.businessDate}>{reportRangeLabel(r.businessDate, r.businessDate)}</time>
          </p>
          {r.comment && <p className="leading-relaxed">{r.comment}</p>}
          <div className="flex flex-wrap gap-1.5">
            {r.tags.map(tag => <Badge key={tag} tone={isProblemTag(tag) ? 'danger' : 'neutral'}>{ratingTagLabel(tag, tagLabels)}</Badge>)}
            {ratingFlags(r).map(f => <span key={f} title={FLAG_HINT}><Badge tone="warning">{f}</Badge></span>)}
          </div>
        </li>
      ))}
    </ul>
  )
}

interface Props {
  row: SalesPerformanceRow
  dateFrom: string
  dateTo: string
  outletId: string
  scope: string
  canViewOrders: boolean
  onClose: () => void
}

export function SalesRatingsPanel({ row, dateFrom, dateTo, outletId, scope, canViewOrders, onClose }: Props) {
  const [page, setPage] = useState(1)
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const salesmanId = ratingsSalesmanFilter(row)
  const q = usePolledQuery(
    () => api.listSalesRatings(ratingsParams({ dateFrom, dateTo, outletId, salesmanId, flaggedOnly, page })),
    [dateFrom, dateTo, outletId, salesmanId, flaggedOnly, page],
    60000,
  )
  const meta = q.data?.meta
  if (meta?.page === page && !q.error) {
    const target = pageToClamp(page, meta.total, RATINGS_PAGE_SIZE)
    if (target !== null) setPage(target)
  }
  const name = salesmanLabel(row)
  const shares = starShares(row.starCounts)
  return (
    <SlideOver open docked title="Detail performa" dirty={false} onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        <section>
          <div className="flex items-center gap-3">
            <Avatar user={{ displayName: name }} className="size-12 bg-paper-1 text-base text-brand-strong" />
            <div>
              <h3 className="text-lg font-semibold">{name}</h3>
              <p className="text-[13px] text-ink-700">{scope} · {reportRangeLabel(dateFrom, dateTo)}</p>
            </div>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-4">
            <div><dt>Penjualan bersih</dt><dd className={row.revenue < 0 ? 'text-danger' : ''}>{wrapMoney(BRAND.currency.format(row.revenue))}</dd></div>
            <div><dt>Transaksi</dt><dd>{row.transactions.toLocaleString('id-ID')}</dd></div>
            <div><dt>Struk terkirim</dt><dd>{row.receiptsSent.toLocaleString('id-ID')}</dd></div>
            <div><dt>Tingkat respons</dt><dd>{row.receiptsSent ? percentText(row.responseRate) : '—'}</dd></div>
          </dl>
        </section>
        {!!row.ratingsReceived && <section className="space-y-3 border-t border-paper-2 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Sebaran bintang</h3>
            <span className="inline-flex items-center gap-1 font-semibold">
              <Star aria-hidden size={16} className="fill-current text-warn-strong" />{avgText(row.avgStars)} / 5
            </span>
          </div>
          <ol className="space-y-2 text-[13px]">
            {[5, 4, 3, 2, 1].map(n => <li className="flex items-center gap-3" key={n}>
              <span>{n} bintang</span>
              <span className="grant-track h-2 flex-1 overflow-hidden rounded-sm" aria-hidden>
                <span className="block h-full bg-brand-strong" style={{ width: shares[n - 1] + '%' }} />
              </span>
              <span className="min-w-7 text-right">{row.starCounts[n - 1].toLocaleString('id-ID')}</span>
            </li>)}
          </ol>
        </section>}
        <section className="border-t border-paper-2 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Penilaian ({flaggedOnly ? row.flaggedCount : row.ratingsReceived})</h3>
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" className="size-4 accent-brand-strong" checked={flaggedOnly}
                onChange={e => { setFlaggedOnly(e.target.checked); setPage(1) }} />
              Hanya yang ditandai
            </label>
          </div>
          {flaggedOnly && <p className="mb-3 text-[13px] text-ink-700">{FLAG_HINT}</p>}
          {meta && meta.total > RATINGS_PAGE_SIZE && <div className="sales-ratings-pager">
            <ReportPager page={page} total={meta.total} limit={RATINGS_PAGE_SIZE} onChange={setPage} />
          </div>}
          <RatingsList rows={q.data?.data ?? []} tagLabels={q.data?.tagLabels} loading={q.loading}
            error={q.error} onRetry={q.refetch} canViewOrders={canViewOrders} flaggedOnly={flaggedOnly} />
        </section>
      </div>
    </SlideOver>
  )
}
