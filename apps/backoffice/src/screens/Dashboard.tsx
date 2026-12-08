import { lazy, Suspense } from 'react'
import type { Promotion } from '@mandalika/api'
import {
  ChevronRight,
  CircleCheck,
  Crown,
  ArrowDownNarrowWide,
  Tag,
  TriangleAlert,
} from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { useOutlet } from '../outlet'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { useCachedList } from '../hooks/useCachedList'
import { productCatalogue } from '../lib/productCatalogue'
import { BRAND } from '../lib/brand'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { PageHeader } from '../ui/PageHeader'
import { Tabs } from '../ui/Tabs'
import { MessageStrip } from '../ui/MessageStrip'
import { CHART_PRIMARY } from '../ui/chartColors'
import { Link } from '../lib/router/Link'
import { canSeeNav } from '../lib/navAccess'
import { DeltaPill, RankedList } from './dashboard/components'
import { canOpenTransactions, contextLine, paymentShareRows, transactionsLink, trendTicks } from './dashboard/ringkasanView'
import { useListState } from '../lib/router/useListState'
import { DASHBOARD_SCHEMA, periodFromSlug, periodSlug } from './dashboard/periodRoute'
import { type Period, PERIOD_TABS, dashboardFetchWindow, lowStock } from './dashboard/metrics'
import { DASHBOARD_POLL_MS, dashboardView, fetchDashboard, type DashboardData } from './dashboard/fetchDashboard'

const COMPARE_TEXT: Record<Period, string> = {
  today: 'vs kemarin',
  '7d': 'vs 7 hari sebelumnya',
  '30d': 'vs 30 hari lalu',
  all: '',
}

// recharts is code-split out of the dashboard's initial bundle; the chart bodies
// live in ./dashboard/Charts and load on first render behind a sized fallback.
const TrendChart = lazy(() =>
  import('./dashboard/Charts').then((m) => ({ default: m.TrendChart })),
)
const CashierChart = lazy(() =>
  import('./dashboard/Charts').then((m) => ({ default: m.CashierChart })),
)

/** Height-reserving placeholder so lazy chart loading does not shift layout. */
function ChartFallback({ height }: { height: number }) {
  return <div className="animate-pulse bg-gray-50 rounded-xl" style={{ height }} />
}

/** The low-stock card reads the shared product list, at most this stale (it used to be re-read every 12 s). */
const DASHBOARD_CATALOGUE_MAX_AGE_MS = 60_000
const DASHBOARD_PROMO_POLL_MS = 60_000
/** Stok produk shows this many rows; the footer counts the rest (the card grows with the page, no inner scroll). */
const LOW_STOCK_ROWS = 12

const LINK_CLASS =
  'inline-flex min-h-6 items-center gap-0.5 rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'

/** A card's top-right link ("Lihat transaksi >"). */
function CardLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={LINK_CLASS}>
      {children}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  )
}

interface ActivityRowProps {
  label: string
  value: string
  sub?: string
  kpi: string
  deltaPct: number | null
  compare: string
}

/** One "Aktivitas penjualan" row: label and sub on the left, the number right-aligned, the period delta under it. */
function ActivityRow({ label, value, sub, kpi, deltaPct, compare }: ActivityRowProps) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm text-ink-900">{label}</p>
        {sub && <p className="text-xs text-ink-500">{sub}</p>}
      </div>
      <div className="flex flex-col items-end gap-1">
        <p data-kpi={kpi} className="text-lg font-black leading-none text-ink-900 tabular-nums">{value}</p>
        <DeltaPill deltaPct={deltaPct} compare={compare} />
      </div>
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const { outletId, activeOutletId, activeOutletName } = useOutlet()
  // The period is in the URL (#/ringkasan?periode=30h); the default stays out of it.
  const [query, setQuery] = useListState(DASHBOARD_SCHEMA)
  const period = periodFromSlug(query.periode)
  const setPeriod = (p: Period) => setQuery({ periode: periodSlug(p) })

  // One poll = one request: the server aggregate of the period (+ previous period for deltas) computed from the
  // same windows the client math used. A backend without the route (404/405) falls back to today's computation over
  // the full order lists (see fetchDashboard); the window deps below keep the poll sliding past midnight.
  const win = dashboardFetchWindow(period)
  const oq = usePolledQuery<DashboardData>(
    () => fetchDashboard(api, period, Date.now(), `${user?.id ?? ''}|${outletId ?? ''}`),
    [outletId, period, win.dateFrom, win.dateTo],
    DASHBOARD_POLL_MS,
  )
  // Only the low-stock card and the promo names read these: the shared product list (served for up to a minute, then
  // refreshed while the tab stays open) and the promotion list on a minute poll, so the order polls above stay the
  // only 12 s traffic. The order numbers do not depend on either.
  const pq = useCachedList(productCatalogue, { maxAgeMs: DASHBOARD_CATALOGUE_MAX_AGE_MS })
  const prq = usePolledQuery<Promotion[]>(() => api.listPromotions(), [outletId], DASHBOARD_PROMO_POLL_MS)

  if (oq.loading || pq.loading)
    return (
      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="surface-card rounded-2xl p-5 animate-pulse h-28" />
        ))}
      </div>
    )

  // The outlet the numbers belong to: a user without the switcher reads their home outlet, never "Semua outlet".
  const outletLabel = activeOutletId ? (activeOutletName ?? 'Outlet terpilih') : null
  const header = (at: Date) => (
    <PageHeader
      title="Ringkasan penjualan"
      meta={contextLine(period, at, outletLabel)}
      actions={<Tabs value={period} onChange={setPeriod} tabs={PERIOD_TABS} />}
    />
  )

  if (!oq.data)
    return (
      <div className="p-6 space-y-6">
        {header(new Date())}
        <MessageStrip tone="error">Data penjualan belum dapat dimuat.</MessageStrip>
      </div>
    )

  const products = pq.data ?? []
  const promotions = prq.data ?? []

  const now = oq.data.now
  const v = dashboardView(oq.data, period, promotions)
  const net = v.net
  const stock = lowStock(products)
  const outCount = stock.filter((s) => s.stock <= 0).length
  const lowCount = stock.length - outCount
  const { trend, trendEmpty, pay, promo, cashiers } = v
  const payRows = paymentShareRows(pay)
  const compare = COMPARE_TEXT[period]
  const canTransactions = canOpenTransactions(user)
  const canInventory = canSeeNav('warehouses', 'manage_inventory', user)
  const canPromotions = canSeeNav('promotions', 'manage_promotions', user)

  return (
    <div className="p-6 space-y-6">
      {header(now)}

      {/* A change of outlet or period clears the data, so numbers still on screen next to an error belong to this scope. */}
      {oq.error && (
        <MessageStrip tone="warning">Pembaruan gagal. Angka terakhir yang berhasil dimuat masih ditampilkan.</MessageStrip>
      )}
      {!net && <MessageStrip tone="info">Data refund belum tersedia. Penjualan menampilkan transaksi selesai.</MessageStrip>}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <Card className="xl:col-span-2 p-5">
          <h3 className="text-sm font-bold text-ink-700">Penjualan bersih</h3>
          <p data-kpi="Penjualan bersih" className="text-3xl font-black text-ink-900 leading-none mt-2 tabular-nums">
            {BRAND.currency.format(v.revenue)}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-xs text-ink-500">
              {net
                ? `Kotor ${BRAND.currency.format(net.gross)} · Refund ${BRAND.currency.format(net.refunds)}`
                : `${v.orders} transaksi`}
            </p>
            <DeltaPill deltaPct={v.deltaRevenue} compare={compare} />
          </div>
          <div className="mt-4">
            {trendEmpty ? (
              <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data penjualan</div>
            ) : (
              <Suspense fallback={<ChartFallback height={220} />}>
                <TrendChart trend={trend} ticks={trendTicks(period, trend)} />
              </Suspense>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-black text-gray-900">Aktivitas penjualan</h3>
            {canTransactions && <CardLink to={transactionsLink(period, now)}>Lihat transaksi</CardLink>}
          </div>
          <div className="mt-2 divide-y divide-gray-50">
            <ActivityRow
              label="Transaksi"
              value={String(v.orders)}
              sub={`${BRAND.currency.format(Math.round(v.aov))} per transaksi`}
              kpi="Transaksi"
              deltaPct={v.deltaOrders}
              compare={compare}
            />
            <ActivityRow
              label="Produk terjual"
              value={v.itemsSold.toLocaleString('id-ID')}
              sub={`${v.distinctProducts} jenis produk`}
              kpi="Produk terjual"
              deltaPct={v.deltaItems}
              compare={compare}
            />
            <ActivityRow
              label="Pelanggan teridentifikasi"
              value={String(v.customers)}
              kpi="Pelanggan teridentifikasi"
              deltaPct={v.deltaCustomers}
              compare={compare}
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 min-[100rem]:grid-cols-4 gap-4 items-start">
        <Card className="p-5">
          <h3 className="font-black text-gray-900 mb-4">Metode pembayaran</h3>
          {payRows.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data</div>
          ) : (
            <ul className="space-y-3">
              {payRows.map((p) => (
                <li key={p.method}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate text-ink-700">{p.label}</span>
                    <span className="whitespace-nowrap tabular-nums">
                      <span className="font-bold text-gray-900">{BRAND.currency.format(p.amount)}</span>
                      <span className="ml-2 inline-block w-10 text-right text-ink-500">{p.percent}%</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-paper-2" aria-hidden="true">
                    <div className="h-2 rounded-full" style={{ width: `${p.barPercent}%`, background: CHART_PRIMARY }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <Crown className="w-4 h-4 text-brand-strong" />
            <h3 className="font-black text-gray-900">Produk Penjualan Teratas</h3>
          </div>
          <RankedList
            rows={v.top.map((p) => ({ name: p.name, right: `${p.qty.toLocaleString('id-ID')} Pcs` }))}
            empty="Belum ada penjualan"
          />
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <ArrowDownNarrowWide className="w-4 h-4 text-brand-strong" />
            <h3 className="font-black text-gray-900">Produk Penjualan Terbawah</h3>
          </div>
          <RankedList
            rows={v.bottom.map((p) => ({ name: p.name, right: `${p.qty.toLocaleString('id-ID')} Pcs` }))}
            empty="Belum ada penjualan"
          />
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-black text-gray-900">Stok produk</h3>
              {/* Not filtered by the period: the stock of this moment. */}
              <p className="text-xs text-ink-500">Kondisi saat ini</p>
            </div>
            {canInventory && <CardLink to="#/inventori/stok">Inventori</CardLink>}
          </div>
          <div className="mt-3">
            {!pq.data ? (
              <p className="text-sm text-ink-500">Stok belum dapat dimuat.</p>
            ) : stock.length === 0 ? (
              <p className="flex items-center gap-2 py-4 text-sm text-ink-700">
                <CircleCheck className="h-5 w-5 text-ok" aria-hidden="true" />
                Semua stok aman
              </p>
            ) : (
              <>
                <p className="flex items-center gap-2 text-sm font-bold text-ink-900">
                  <TriangleAlert className="h-4 w-4 text-warn" aria-hidden="true" />
                  {outCount} habis · {lowCount} menipis
                </p>
                <div className="mt-2 divide-y divide-gray-50">
                  {stock.slice(0, LOW_STOCK_ROWS).map((s) => (
                    <div key={s.name} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="text-ink-700 truncate min-w-0">{s.name}</span>
                      {s.stock <= 0 ? <Badge tone="danger">Habis</Badge> : <Badge tone="warning">Sisa {s.stock}</Badge>}
                    </div>
                  ))}
                  {stock.length > LOW_STOCK_ROWS && (
                    <p className="py-2.5 text-xs font-bold text-ink-700">dan {stock.length - LOW_STOCK_ROWS} lainnya, lihat di Inventori</p>
                  )}
                </div>
              </>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-brand-strong" />
              <h3 className="font-black text-gray-900">Promosi</h3>
            </div>
            {canPromotions && <CardLink to="#/promosi/daftar">Daftar promosi</CardLink>}
          </div>
          <div className="flex items-start justify-between mb-3">
            <div>
              <p className="text-xs text-ink-500 font-bold">Total Penggunaan</p>
              <p className="text-xl font-black text-gray-900">{promo.totalCount}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-ink-500 font-bold">Total Jumlah Promo</p>
              <p className="text-xl font-black text-gray-900">{BRAND.currency.format(promo.totalAmount)}</p>
            </div>
          </div>
          <RankedList
            rows={promo.rows.map((r) => ({
              name: r.name,
              right: <span className={r.count === 0 ? 'text-ink-500' : ''}>{r.count}</span>,
            }))}
            empty="Belum ada promosi"
          />
        </Card>

        <Card className="xl:col-span-2 p-5">
          <h3 className="font-black text-gray-900 mb-4">Performa Kasir</h3>
          {cashiers.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data</div>
          ) : (
            <Suspense fallback={<ChartFallback height={Math.max(200, cashiers.length * 36)} />}>
              <CashierChart cashiers={cashiers} />
            </Suspense>
          )}
        </Card>
      </div>
    </div>
  )
}
