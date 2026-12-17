import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Gift, Info } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { wrapMoney } from '../../ui/wrapMoney'
import { GrantBreakdown } from './GrantBreakdown'
import { GrantDetailPanel } from './GrantDetailPanel'
import { ReportDateFilters } from './ReportDateFilters'
import { whenShort } from './shiftReport'
import { Select } from '../../ui/Field'
import { StatTiles } from '../../ui/StatTiles'
import { useListState } from '../../lib/router/useListState'
import { PAGE_ONLY_SCHEMA, dateRangeError, dayToQuery, isAnswerFor, pageOf, pageToClamp, totalPagesOf, uuidOf } from './reportFilters'
import { ReportPager } from './ReportPager'
import type { components } from '@mandalika/api'
import { useCachedList } from '../../hooks/useCachedList'
import { productCatalogue } from '../../lib/productCatalogue'
import { PROMOTION_TYPE, labelOf } from '../../lib/labels'

type Report = components['schemas']['PromoRewardGrantReport']
type Promotion = components['schemas']['Promotion']
type Grant = Report['data'][number] & { key: string }

const LIMIT = 50
type GrantType = NonNullable<Parameters<typeof api.listPromoRewardGrants>[0]>['promotionType']

/** The promo types the report can be narrowed to; the URL value is checked against it, anything else reads as all types. */
const TYPE_OPTIONS: readonly { value: '' | NonNullable<GrantType>; label: string }[] = [
  { value: '', label: 'Semua jenis' },
  { value: 'buy_x_get_y', label: PROMOTION_TYPE.buy_x_get_y.label },
  { value: 'bundle', label: PROMOTION_TYPE.bundle.label },
  { value: 'spin_wheel', label: PROMOTION_TYPE.spin_wheel.label },
]

function typeOf(raw: string): GrantType | undefined {
  return TYPE_OPTIONS.find((o) => o.value !== '' && o.value === raw)?.value || undefined
}

const GRANTS_SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  promo: { key: 'promo', default: '' },
  produk: { key: 'produk', default: '' },
  jenis: { key: 'jenis', default: '' },
  hal: PAGE_ONLY_SCHEMA.hal,
}

const money = (value?: number) => value == null ? '—' : wrapMoney(BRAND.currency.format(value))
const count = (value?: number) => value?.toLocaleString('id-ID') ?? '—'
const productLabel = (g: Grant) => [g.productName || '—', g.variantSize].filter(Boolean).join(' · ')

const GRANT_COLUMNS: Column<Grant>[] = [
  {
    id: 'order', header: 'No. struk', cell: g => (
      <span className="block py-2">
        <span className="block font-semibold text-brand-strong">{g.orderNumber || '—'}</span>
        <span className="block mt-1 text-xs text-ink-500">{whenShort(g.createdAt)}</span>
        <span className="trx-compact mt-1 text-xs">{productLabel(g)}</span>
        <span className="trx-compact mt-1 text-xs text-ink-500">{g.promotionName || '—'}</span>
      </span>
    ),
  },
  { id: 'promosi', header: 'Promosi', cell: g => g.promotionName || '—' },
  { id: 'jenis', header: 'Jenis', cell: g => labelOf(PROMOTION_TYPE, g.promotionType).label },
  { id: 'produk', header: 'Produk hadiah', cell: productLabel },
  { id: 'harga', header: 'Harga normal per item', align: 'right', cell: g => money(g.fullPrice) },
  { id: 'qty', header: 'Jumlah', align: 'right', cell: g => `${count(g.quantity)} item` },
  {
    id: 'nilai', header: 'Nilai hadiah', align: 'right',
    cell: g => <span className="flex items-center justify-end gap-2 font-semibold">
      {money(g.valueGivenAway)}<ChevronRight size={16} aria-hidden className="shrink-0 text-brand-strong" />
    </span>,
  },
]

interface Props {
  dateFrom: string
  dateTo: string
  today: string
  outletId: string
  scope: string
  canViewOrders: boolean
}

// Keep a historical selection visible even if the catalogue no longer lists its ID.
function choices(list: ReadonlyArray<{ id: string; name: string }>, selected: string, fallback: string) {
  return selected && !list.some(o => o.id === selected) ? [{ id: selected, name: fallback }, ...list] : list
}

export function PromoGrantsTab({ dateFrom, dateTo, today, outletId, scope, canViewOrders }: Props) {
  const [state, setState] = useListState(GRANTS_SCHEMA)
  const promotionId = uuidOf(state.promo)
  const productId = uuidOf(state.produk)
  const promotionType = typeOf(state.jenis)
  const page = pageOf(state.hal)
  const error = dateRangeError(dateFrom, dateTo)
  const pq = usePolledQuery<Promotion[]>(() => api.listPromotions(), [outletId])
  const prq = useCachedList(productCatalogue)
  const promotions = choices(pq.data ?? [], promotionId, 'Promosi terpilih')
  const products = choices(prq.data ?? [], productId, 'Produk terpilih')
  const summary = [
    promotions.find(p => p.id === promotionId)?.name ?? '',
    TYPE_OPTIONS.find(t => t.value === promotionType)?.label ?? '',
    products.find(p => p.id === productId)?.name ?? '',
  ].filter(Boolean)
  const params = { dateFrom, dateTo, outletId, promotionId, productId, promotionType, page, limit: LIMIT }

  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter hadiah promo"
        value={{ dateFrom, dateTo, promo: promotionId, produk: productId, jenis: promotionType ?? '' }}
        reset={{ dateFrom: today, dateTo: today, promo: '', produk: '', jenis: '' }}
        summary={summary}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          promo: v.promo, produk: v.produk, jenis: v.jenis, hal: 1,
        }, { replace: v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <Select label="Promosi" value={v.promo} onChange={e => set({ ...v, promo: e.target.value })}>
            <option value="">Semua promosi</option>
            {promotions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Select label="Jenis" aria-label="Jenis" value={v.jenis} onChange={e => set({ ...v, jenis: e.target.value })}>
            {TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Select label="Produk" value={v.produk} onChange={e => set({ ...v, produk: e.target.value })}>
            <option value="">Semua produk</option>
            {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </>}
        extra={() => <p className="text-[13px] text-ink-700 max-lg:mt-4">{scope} · Berdasarkan hari bisnis penjualan</p>}
      />
      {(pq.error || prq.error) && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
          Pilihan {[pq.error && 'promosi', prq.error && 'produk'].filter(Boolean).join(' dan ')} gagal dimuat.
          <Button variant="secondary" onClick={() => {
            if (pq.error) void pq.refetch()
            if (prq.error) void prq.refetch()
          }}>Coba lagi</Button>
        </div>
      )}
      {error ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{error}</p> : (
        <GrantResults key={JSON.stringify(params)} params={params} canViewOrders={canViewOrders}
          filtered={summary.length > 0} />
      )}
    </div>
  )
}

interface ResultsProps {
  params: NonNullable<Parameters<typeof api.listPromoRewardGrants>[0]> & { page: number }
  canViewOrders: boolean
  filtered: boolean
}

// Remounted on a query change so a previous outlet's totals or drawer cannot remain visible.
function GrantResults({ params, canViewOrders, filtered }: ResultsProps) {
  const [, setState] = useListState(GRANTS_SCHEMA)
  const [selected, setSelected] = useState<string | null>(null)
  const rq = usePolledQuery<Report>(() => api.listPromoRewardGrants(params), [])
  const { summary, meta } = rq.data ?? {}
  const { page } = params
  const rows = (rq.data?.data ?? []).map((g, index) => ({
    ...g,
    // The server groups by these four keys. A position alone could identify a different gift after a poll.
    key: JSON.stringify([g.orderId ?? g.orderNumber, g.promotionId, g.productId, g.variantSize, index]),
  }))
  const detail = rows.find(g => g.key === selected)
  if (selected && !detail) setSelected(null)

  useEffect(() => {
    if (rq.loading || rq.error || !meta || !isAnswerFor(meta, page)) return
    const target = pageToClamp(page, meta.total, meta.limit || LIMIT)
    if (target !== null) setState({ hal: target }, { replace: true })
  }, [rq.loading, rq.error, meta, page, setState])

  return (
    <>
      <StatTiles label="Ringkasan hadiah promo" className="report-summary" columns="grid-cols-3"
        tiles={[
          { label: 'Total nilai hadiah', value: money(summary?.totalValue) },
          { label: 'Jumlah item', value: count(summary?.totalItems) },
          { label: 'Jumlah transaksi', value: count(summary?.totalOrders) },
        ]} />
      <details className="group text-[13px] text-ink-700">
        <summary className="flex cursor-pointer items-center gap-2 text-brand-strong max-lg:min-h-11">
          <Info size={16} className="shrink-0" aria-hidden />
          Cara menghitung nilai hadiah
          <ChevronDown size={15} aria-hidden className="shrink-0 group-open:rotate-180" />
        </summary>
        <p className="mt-2 max-w-4xl leading-relaxed">
          Nilai hadiah dihitung dari selisih harga normal dan harga promo. Transaksi yang dibatalkan atau direfund penuh tidak dihitung.
          Retur sebagian mengurangi jumlah dan nilai hadiah jika item retur terhubung ke hadiah. Satu struk dapat memuat beberapa hadiah.
        </p>
      </details>
      {summary && ((summary.byPromotion?.length ?? 0) > 0 || (summary.byProduct?.length ?? 0) > 0) && (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <GrantBreakdown group="promotion" rows={summary.byPromotion ?? []} total={summary.totalValue} />
          <GrantBreakdown group="product" rows={summary.byProduct ?? []} total={summary.totalValue} />
        </div>
      )}
      <div className="trx-table">
        <DataTable title="Rincian hadiah" titleCount={meta?.total} caption="Rincian hadiah"
          titleDescription="Dikelompokkan per struk, promosi, produk, dan varian"
          columns={GRANT_COLUMNS} rows={rows} rowKey={g => g.key} rowHeight={64}
          selectedKey={selected} onRowClick={g => setSelected(g.key)}
          loading={rq.loading && !rq.data}
          error={rq.error ? `Gagal memuat hadiah promo. ${rq.data ? 'Data sebelumnya masih ditampilkan. ' : ''}${rq.error}` : null}
          onRetry={() => void rq.refetch()}
          empty={<EmptyState icon={<Gift />} title={filtered ? 'Tidak ada hadiah yang sesuai dengan filter' : 'Belum ada hadiah promo pada rentang ini'} />}
          footer={meta && totalPagesOf(meta.total, meta.limit || LIMIT) > 1
            ? <ReportPager page={page} total={meta.total} limit={meta.limit || LIMIT} onChange={hal => setState({ hal })} />
            : undefined}
        />
      </div>
      {detail && <GrantDetailPanel grant={detail} canViewOrders={canViewOrders} onClose={() => setSelected(null)} />}
    </>
  )
}
