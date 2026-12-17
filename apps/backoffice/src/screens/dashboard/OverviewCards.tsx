import { useContext } from 'react'
import { ChevronRight, Package, ReceiptText, Users, Wallet } from 'lucide-react'
import { BRAND } from '../../lib/brand'
import { formatCount } from '../../lib/countLabel'
import { Link } from '../../lib/router/Link'
import { NavBadgeContext } from '../../shell/navBadges'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { DeltaPill } from './components'
import type { DashboardView } from './dashboardView'
import type { overview } from './overview'

const money = BRAND.currency.format

export function SalesKpis({ v, compare }: { v: DashboardView; compare: string }) {
  const metrics = [
    { label: 'Penjualan bersih', icon: Wallet, value: money(v.revenue), delta: v.deltaRevenue },
    { label: 'Transaksi', icon: ReceiptText, value: formatCount(v.orders), delta: v.deltaOrders },
    { label: 'Produk terjual', icon: Package, value: formatCount(v.itemsSold), delta: v.deltaItems },
    { label: 'Pelanggan teridentifikasi', icon: Users, value: formatCount(v.customers), delta: v.deltaCustomers },
  ]
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {metrics.map(({ label, value, icon: Icon, delta }, i) => (
        <Card key={label} className="min-w-0 p-4">
          <h2 className="flex items-center justify-between gap-1 text-sm font-medium text-ink-700 xl:max-[1450px]:min-h-10">
            {i === 0 && !v.net ? 'Penjualan' : label}
            <Icon className="size-5 shrink-0 text-brand" aria-hidden="true" />
          </h2>
          <p data-kpi={label} className="my-2 text-2xl font-semibold tracking-tight tabular-nums text-ink-900 wrap-anywhere">{value}</p>
          {compare && <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
            {delta == null ? 'Belum ada pembanding' : <><DeltaPill deltaPct={delta} />{compare}</>}
          </div>}
        </Card>
      ))}
    </div>
  )
}

export function DashboardActions({ model }: { model: ReturnType<typeof overview> }) {
  const badgeOf = useContext(NavBadgeContext)
  return (
    <Card className="min-w-0 overflow-hidden flex flex-col">
      <h2 className="border-b border-paper-2 bg-paper-1 px-5 py-3 text-base font-semibold tracking-tight">{model.actionTitle}</h2>
      <ul className="flex flex-col flex-1 divide-y divide-paper-2">
        {model.actions.map(({ key, id, icon: Icon, title, detail, to }) => {
          const badge = id !== 'reports' || key === 'oversell' ? badgeOf(id) : null
          return (
            <li className="flex flex-1" key={to}>
              <Link className="flex w-full items-center gap-3 px-4 py-3 hover:bg-paper-1 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand" to={to}>
                <Icon aria-hidden="true" className="size-5 shrink-0 text-brand" />
                <span className="flex-1 text-sm font-medium">{title}
                  <span className="mt-0.5 block text-xs font-normal text-ink-500">{detail}</span>
                </span>
                {badge && <Badge tone={badge.tone === 'warn' ? 'warning' : 'danger'}>{badge.count}</Badge>}
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-brand" />
              </Link>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function SalesDetails({ v }: { v: DashboardView }) {
  const rows = [
    ...(v.net ? [['Penjualan kotor', money(v.net.gross)], ['Refund', money(v.net.refunds)]] : []),
    ['Rata-rata per transaksi', money(Math.round(v.aov))],
    ['Jenis produk terjual', formatCount(v.distinctProducts)],
  ]
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold tracking-tight">Rincian penjualan</h2>
      <dl className="mt-3 divide-y divide-paper-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-1 py-3">
            <dt className="text-ink-700">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

export function CashierTable({ v }: { v: DashboardView }) {
  return (
    <Card className="min-w-0 p-5 xl:col-span-2">
      <h2 className="text-base font-semibold tracking-tight">Performa kasir</h2>
      <p className="mt-1 text-xs text-ink-500">Hingga 8 kasir dengan transaksi selesai terbanyak</p>
      {v.cashiers.length === 0 ? <p className="py-10 text-center text-sm text-ink-500">Belum ada transaksi selesai</p> :
        <table className="mt-4 w-full text-right text-sm tabular-nums max-sm:text-xs">
          <thead className="text-ink-500"><tr>
            <th className="text-left font-medium pb-2">Kasir</th>
            <th className="font-medium pb-2">Transaksi</th>
            <th className="font-medium pb-2">Penjualan</th>
          </tr></thead>
          <tbody>{v.cashiers.map(c => (
            <tr key={c.id} className="border-t border-paper-2">
              <th scope="row" className="py-3 text-left font-medium wrap-anywhere">{c.name}</th>
              <td className="px-2">{formatCount(c.transactions)}</td>
              <td className="font-semibold wrap-anywhere">{money(c.revenue)}</td>
            </tr>
          ))}</tbody>
        </table>}
    </Card>
  )
}
