import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
  ResponsiveContainer,
  LabelList,
} from 'recharts'
import { compactRupiah, isAllZero } from '../../lib/axisFormat'
import { BRAND } from '../../lib/brand'
import {
  CHART_PRIMARY,
  CHART_GRID,
  CHART_AXIS,
  CHART_TOOLTIP,
} from '../../ui/chartColors'
import type { TrendPoint, CashierRow } from './metrics'


interface TrendChartProps {
  trend: TrendPoint[]
  /** The x labels to print (see trendTicks); every bucket still draws its bar. */
  ticks: string[]
}

/** Tren Penjualan — daily/hourly/monthly net revenue bars (a refund day can be negative). */
export function TrendChart({ trend, ticks }: TrendChartProps) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={trend}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 12, fontWeight: 700, fill: CHART_AXIS }}
          axisLine={false}
          tickLine={false}
          ticks={ticks}
          interval="preserveStartEnd"
          minTickGap={8}
        />
        <YAxis
          tickFormatter={compactRupiah}
          tick={{ fontSize: 12, fill: CHART_AXIS }}
          axisLine={false}
          tickLine={false}
          width="auto"
          hide={isAllZero(trend.map((p) => p.revenue))}
        />
        <Tooltip
          formatter={(v) => [BRAND.currency.format(Number(v)), 'Penjualan']}
          contentStyle={CHART_TOOLTIP}
          cursor={{ fill: 'var(--muted)' }}
        />
        <ReferenceLine y={0} stroke={CHART_AXIS} strokeWidth={1} />
        <Bar isAnimationActive={false} dataKey="revenue" maxBarSize={48} fill={CHART_PRIMARY} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

interface CashierChartProps {
  cashiers: CashierRow[]
}

/** Performa Kasir — horizontal transaction bars per cashier. */
export function CashierChart({ cashiers }: CashierChartProps) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(200, cashiers.length * 36)}>
      <BarChart
        data={cashiers}
        layout="vertical"
        barSize={16}
        margin={{ left: 0, right: 36, top: 0, bottom: 0 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={{ fontSize: 12, fill: CHART_AXIS }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          tick={{ fontSize: 12, fontWeight: 700, fill: CHART_AXIS }}
          axisLine={false}
          tickLine={false}
          width={112}
        />
        <Tooltip
          formatter={(v, n) => [
            n === 'revenue' ? BRAND.currency.format(Number(v)) : `${v} transaksi`,
            n === 'revenue' ? 'Penjualan' : 'Transaksi',
          ]}
          contentStyle={CHART_TOOLTIP}
          cursor={{ fill: 'var(--muted)' }}
        />
        {/* One measure, one colour: a cashier is named on the axis, so a hue per bar would say nothing. */}
        <Bar isAnimationActive={false} dataKey="transactions" fill={CHART_PRIMARY} radius={[0, 4, 4, 0]}>
          <LabelList dataKey="transactions" position="right" fontSize={11} fontWeight={700} fill={CHART_AXIS} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

const Charts = { TrendChart, CashierChart }
export default Charts
