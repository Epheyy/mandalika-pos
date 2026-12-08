/*
 * Pure pieces of the Ringkasan layout: the context line under the title, the fixed chart ticks, the payment shares,
 * and the Transaksi link / back link that carry the dashboard's date window.
 */
import { format } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import { buildHash } from '../../lib/router/hash'
import { type NavUser } from '../../lib/navAccess'
import { dashboardAggregateParams } from './dashboardView'
import { DEFAULT_PERIOD, periodFromSlug, periodSlug } from './periodRoute'
import { type PayRow, type Period, type TrendPoint, periodInterval } from './metrics'

const UNIT_OF: Readonly<Record<Period, string>> = { today: 'Per jam', '7d': 'Per hari', '30d': 'Per hari', all: 'Per bulan' }

/** The chart's bucket size, in words ("Per jam"). Follows the trend buckets: today = hours, 7/30 days = days, all = months. */
export const periodUnit = (period: Period): string => UNIT_OF[period]

/** "5 Desember 2026", "29 November – 5 Desember 2026" (the year shows on both ends only when they differ), "Semua tanggal". */
export function periodRangeLabel(period: Period, now: Date): string {
  if (period === 'all') return 'Semua tanggal'
  const { start, end } = periodInterval(period, now)
  const day = (d: Date, pattern: string) => format(d, pattern, { locale: idLocale })
  if (period === 'today') return day(end, 'd MMMM yyyy')
  const sameYear = start.getFullYear() === end.getFullYear()
  return `${day(start, sameYear ? 'd MMMM' : 'd MMMM yyyy')} – ${day(end, 'd MMMM yyyy')}`
}

/** "5 Desember 2026 · Per jam · Semua outlet". `outletName` null = the combined view. */
export function contextLine(period: Period, now: Date, outletName: string | null): string {
  return [periodRangeLabel(period, now), periodUnit(period), outletName ?? 'Semua outlet'].join(' · ')
}

const TODAY_TICKS = ['00', '04', '08', '12', '16', '20', '23']
const THIRTY_DAY_STEP = 5
const MAX_MONTH_TICKS = 8

/**
 * The x-axis labels to print: Hari ini = 00, 04, 08, 12, 16, 20, 23; 7 hari = every day; 30 hari = every 5th day from the
 * first plus the last; Semua = every month, thinned evenly (last month kept) once there are more than eight.
 */
export function trendTicks(period: Period, trend: readonly TrendPoint[]): string[] {
  const labels = trend.map((p) => p.label)
  if (period === 'today') return TODAY_TICKS.filter((t) => labels.includes(t))
  if (period === '7d') return labels
  if (period === '30d') return labels.filter((_, i) => i % THIRTY_DAY_STEP === 0 || i === labels.length - 1)
  if (labels.length <= MAX_MONTH_TICKS) return labels
  const step = Math.ceil(labels.length / MAX_MONTH_TICKS)
  return labels.filter((_, i) => (labels.length - 1 - i) % step === 0)
}

export interface PayShareRow {
  method: string
  label: string
  amount: number
  /** Whole percent of the positive total (0 for a method with nothing or a net refund). */
  percent: number
  /** Bar width as a percent of the full track; same scale for every row. */
  barPercent: number
}

/** Payment methods on ONE scale: each row's share of the positive total. */
export function paymentShareRows(pay: readonly PayRow[]): PayShareRow[] {
  const total = pay.reduce((s, p) => s + Math.max(0, p.amount), 0)
  return pay.map((p) => {
    const share = total > 0 && p.amount > 0 ? (p.amount / total) * 100 : 0
    return { method: p.method, label: p.label, amount: p.amount, percent: Math.round(share), barPercent: share }
  })
}

/** "Lihat transaksi": Transaksi on the dashboard's own window, remembering where it came from (asal) and the period. */
export function transactionsLink(period: Period, now: Date): string {
  const p = dashboardAggregateParams(period, now)
  const window = period === 'all' ? { semua: 1 } : { dari: p.dateFrom, sampai: p.dateTo }
  return buildHash(['laporan', 'transaksi'], { ...window, asal: 'ringkasan', periode: period === DEFAULT_PERIOD ? undefined : periodSlug(period) })
}

/** Where "Kembali ke Ringkasan" goes: the dashboard with the period it was left on; null when Transaksi was not opened from it. */
export function backToRingkasanHash(query: Readonly<Record<string, string>>): string | null {
  if (query.asal !== 'ringkasan') return null
  const period = periodFromSlug(query.periode ?? '')
  return buildHash(['ringkasan'], { periode: period === DEFAULT_PERIOD ? undefined : periodSlug(period) })
}

/** Transaksi is a Laporan tab gated by view_transactions (the admin passes). */
export const canOpenTransactions = (user: NavUser | null): boolean =>
  !!user && (user.role === 'admin' || (user.permissions ?? []).includes('view_transactions'))
