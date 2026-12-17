import { lazy, Suspense, useState } from 'react'
import type { Promotion } from '@mandalika/api'
import {
  ChevronRight,
  CircleCheck,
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
import { canSeeTab, tabsOf } from '../lib/router/routes'
import { formatCount } from '../lib/countLabel'
import { overview } from './dashboard/overview'
import { SalesKpis, DashboardActions, CashierTable, SalesDetails } from './dashboard/OverviewCards'
import { RankedList } from './dashboard/components'
import { ProductRanking } from './dashboard/ProductRanking'
import { canOpenTransactions, contextLine, paymentShareRows, transactionsLink, trendTicks } from './dashboard/ringkasanView'
import { useListState } from '../lib/router/useListState'
import { DASHBOARD_SCHEMA, periodFromSlug, periodSlug } from './dashboard/periodRoute'
import { type Period, PERIOD_TABS, dashboardFetchWindow, lowStock } from './dashboard/metrics'
import { DASHBOARD_POLL_MS, dashboardView, fetchDashboard, type DashboardData } from './dashboard/fetchDashboard'

const COMPARE_TEXT: Record<Period, string> = {
  today: 'vs kemarin',
  '7d': 'vs 7 hari sebelumnya',
  '30d': 'vs 30 hari sebelumnya',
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

const CARD_TITLE = 'text-base font-semibold tracking-tight text-ink-900'
const LINK_CLASS =
  'inline-flex min-h-6 max-lg:min-h-11 items-center gap-0.5 rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'

/** A card's top-right link ("Lihat transaksi >"). */
function CardLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={LINK_CLASS}>
      {children}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  )
}

export default function Dashboard() {
  const [mode, setMode] = useState<'chart' | 'table'>('chart')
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
    [user?.id, outletId, period, win.dateFrom, win.dateTo],
    DASHBOARD_POLL_MS,
  )
  // Only the low-stock card and the promo names read these: the shared product list (served for up to a minute, then
  // refreshed while the tab stays open) and the promotion list on a minute poll, so the order polls above stay the
  // only 12 s traffic. The order numbers do not depend on either.
  // The link lands on the Stok tab, so it follows that tab's permission.
  const stokTab = tabsOf('warehouses').find((t) => t.slug === 'stok')
  const canInventory = !!stokTab && canSeeTab(stokTab, user)
  const canPromotions = canSeeNav('promotions', 'manage_promotions', user)

  const pq = useCachedList(productCatalogue, { enabled: canInventory, maxAgeMs: DASHBOARD_CATALOGUE_MAX_AGE_MS })
  const prq = usePolledQuery<Promotion[]>(() => canPromotions ? api.listPromotions() : Promise.resolve([]), [outletId, canPromotions], DASHBOARD_PROMO_POLL_MS)

  if (oq.loading)
    return (
      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="surface-card rounded-2xl p-5 animate-pulse h-28" />
        ))}
      </div>
    )

  // The outlet the numbers belong to: a user without the switcher reads their home outlet, never "Semua outlet".
  const outletLabel = activeOutletId ? (activeOutletName ?? 'Outlet terpilih') : null
  const model = overview(user, period, oq.data?.now ?? new Date())
  const header = (at: Date) => (
    <PageHeader
      title={model.title}
      className="[&_h1]:text-brand!"
      meta={contextLine(period, at, outletLabel)}
      actions={<Tabs className="max-sm:[&_button]:px-2!" label="Periode penjualan" value={period} onChange={setPeriod} tabs={PERIOD_TABS} />}
    />
  )

  if (!oq.data)
    return (
      <div className="p-6 space-y-5">
        {header(new Date())}
        <MessageStrip tone="error">Data penjualan belum dapat dimuat lengkap. {oq.error}</MessageStrip>
      </div>
    )

  const products = pq.data ?? []
  const promotions = prq.data ?? []

  const now = oq.data.now
  const v = dashboardView(oq.data, period, promotions)
  const net = v.net
  const stock = canInventory ? lowStock(products) : []
  const outCount = stock.filter((s) => s.stock <= 0).length
  const lowCount = stock.length - outCount
  const { trend, trendEmpty, pay, promo, cashiers } = v
  const payRows = paymentShareRows(pay)
  const compare = COMPARE_TEXT[period]
  const canTransactions = canOpenTransactions(user)
  const trendCard = (
    <Card className={model.actions.length || model.supervisor ? 'min-w-0 p-5 xl:col-span-2' : 'min-w-0 p-5 xl:col-span-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={CARD_TITLE}>{net ? 'Tren penjualan bersih' : 'Tren penjualan'}</h2>
        <Tabs variant="sub" className="h-10 [&_button]:h-9" label="Tampilan tren" value={mode} onChange={setMode}
          tabs={[{ id: 'chart', label: 'Grafik' }, { id: 'table', label: 'Tabel' }]} />
      </div>
      <div className="my-3">
        {trendEmpty ? (
          <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data penjualan</div>
        ) : mode === 'chart' ? (
          <Suspense fallback={<ChartFallback height={220} />}>
            <TrendChart trend={trend} ticks={trendTicks(period, trend)} />
          </Suspense>
        ) : (
          <div className="min-h-55 max-h-76 overflow-auto" tabIndex={0} role="region" aria-label="Rincian tren">
            <table className="w-full text-right text-sm tabular-nums">
              <thead className="sticky top-0 bg-paper-1"><tr>
                <th className="p-2 text-left">{period === 'today' ? 'Jam' : period === 'all' ? 'Bulan' : 'Hari'}</th>
                <th className="p-2">{net ? 'Penjualan bersih' : 'Penjualan'}</th>
              </tr></thead>
              <tbody>{trend.map(row => (
                <tr className="border-b border-paper-2" key={row.label}>
                  <th scope="row" className="p-2 text-left font-medium">{row.label}</th>
                  <td className="p-2">{BRAND.currency.format(row.revenue)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-paper-2 pt-3 text-xs text-ink-500">
        {model.analyst || model.supervisor ? <span>{formatCount(v.orders)} transaksi selesai</span> :
          <div className="space-y-1">
            {net && <p>Kotor {BRAND.currency.format(net.gross)} · Refund {BRAND.currency.format(net.refunds)}</p>}
            <p>{BRAND.currency.format(Math.round(v.aov))} per transaksi · {formatCount(v.distinctProducts)} jenis produk</p>
          </div>}
        {canTransactions && <CardLink to={transactionsLink(period, now)}>Lihat transaksi</CardLink>}
      </div>
    </Card>
  )

  const paymentCard = (
    <Card className="p-5">
      <h2 className={`${CARD_TITLE} mb-4`}>Metode pembayaran</h2>
      {payRows.length === 0 ? (
        <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data</div>
      ) : (
        <ul className="space-y-3">
          {payRows.map((p) => (
            <li key={p.method}>
              <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
                <span className="min-w-0 truncate text-ink-700">{p.label}</span>
                <span className="whitespace-nowrap tabular-nums">
                  <span className="font-bold text-ink-900">{BRAND.currency.format(p.amount)}</span>
                  <span className="ml-2 inline-block w-10 text-right text-ink-500">{p.percent}%</span>
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-paper-1" aria-hidden="true">
                <div className="h-1.5 rounded-full" style={{ width: `${p.barPercent}%`, background: CHART_PRIMARY }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )

  const stockCard = canInventory && (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className={CARD_TITLE}>Stok produk</h2>
          {/* Not filtered by the period: the stock of this moment. */}
          <p className="text-xs text-ink-500">Kondisi saat ini</p>
        </div>
        <CardLink to="#/inventori/stok">Inventori</CardLink>
      </div>
      <div className="mt-3">
        {pq.error && pq.data && (
          <MessageStrip tone="warning" className="mb-3">Pembaruan stok gagal; data terakhir ditampilkan.</MessageStrip>
        )}
        {pq.loading ? <p className="text-sm text-ink-500">Memuat stok…</p> : !pq.data ? (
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
            <div className="mt-2 divide-y divide-paper-2">
              {stock.slice(0, LOW_STOCK_ROWS).map((s) => (
                <div key={s.name} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="text-ink-700 wrap-anywhere min-w-0">{s.name}</span>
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
  )

  const promoCard = canPromotions && (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className={CARD_TITLE}>Promosi</h2>
        <CardLink to="#/promosi/daftar">Daftar promosi</CardLink>
      </div>
      {prq.error && <MessageStrip tone="warning">Daftar nama promosi belum dapat diperbarui.</MessageStrip>}
      {prq.loading && <p className="text-sm text-ink-500">Memuat promosi…</p>}
      {prq.data && (
        <>
          <div className="flex flex-wrap gap-1 items-start justify-between mb-3">
            <div>
              <p className="text-xs text-ink-500 font-bold">Penggunaan</p>
              <p className="text-lg font-semibold text-ink-900">{formatCount(promo.totalCount)}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-ink-500 font-bold">Nilai promosi</p>
              <p className="text-lg font-semibold text-ink-900">{BRAND.currency.format(promo.totalAmount)}</p>
            </div>
          </div>
          <RankedList
            rows={promo.rows.map((r) => ({
              name: r.name,
              right: <span className={r.count === 0 ? 'text-ink-500' : ''}>{r.count}</span>,
            }))}
            empty="Belum ada promosi"
          />
        </>
      )}
    </Card>
  )

  const cashierCard = (
    <Card className={canPromotions ? 'xl:col-span-2 p-5' : 'xl:col-span-3 p-5'}>
      <h2 className={`${CARD_TITLE} mb-4`}>Performa kasir</h2>
      {cashiers.length === 0 ? (
        <div className="h-52 flex items-center justify-center text-ink-500 text-sm">Belum ada data</div>
      ) : (
        <Suspense fallback={<ChartFallback height={Math.max(200, cashiers.length * 36)} />}>
          <CashierChart cashiers={cashiers} />
        </Suspense>
      )}
    </Card>
  )

  return (
    <div className="space-y-4 p-4 md:p-6 xl:px-8">
      {header(now)}
      {/* A change of outlet or period clears the data, so numbers still on screen next to an error belong to this scope. */}
      {oq.error && (
        <MessageStrip tone="warning">Pembaruan gagal. Angka terakhir yang berhasil dimuat masih ditampilkan.</MessageStrip>
      )}
      {!net && <MessageStrip tone="info">Data refund belum tersedia. Penjualan menampilkan transaksi selesai.</MessageStrip>}

      <SalesKpis v={v} compare={compare} />
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {model.supervisor ? <CashierTable v={v} /> : trendCard}
        {model.actions.length > 0 && <DashboardActions model={model} />}
        {model.supervisor && trendCard}
        {paymentCard}
        <ProductRanking top={v.top} bottom={v.bottom} wide={model.supervisor} />
        {(model.supervisor || model.analyst) && <SalesDetails v={v} />}
        {stockCard}
        {promoCard}
        {!model.supervisor && cashierCard}
      </div>
    </div>
  )
}
