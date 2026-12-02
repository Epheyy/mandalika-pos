import type { StockHealthRow } from '@mandalika/api'
import { encodeSku } from './kartuStokUrl'

/** On-screen dead-stock cut-off choices; the saved setting joins them when it is another value. */
export const DEAD_DAY_CHOICES = [30, 60, 90, 180, 365] as const

export function deadDayOptions(saved: number): number[] {
  return Array.from(new Set<number>([...DEAD_DAY_CHOICES, saved])).sort((a, b) => a - b)
}

/** Health rows keyed like the Kartu Stok link (`<productId>|<variantSize>`). */
export function stockHealthIndex(rows: readonly StockHealthRow[]): Map<string, StockHealthRow> {
  return new Map(rows.map((r) => [encodeSku(r), r]))
}

export function inTransitLabel(n: number | undefined): string {
  return n ? String(n) : '-'
}

/** Daily average to one decimal, decimal comma; a positive average that rounds to 0 reads `<0,1`. */
export function avgDailyLabel(sold: number, days: number): string {
  if (sold <= 0) return '0/hari'
  const tenths = Math.round((sold * 10) / Math.max(1, days))
  if (tenths === 0) return '<0,1/hari'
  const whole = Math.floor(tenths / 10)
  const frac = tenths % 10
  return `${whole}${frac ? `,${frac}` : ''}/hari`
}

export function daysOfInventoryLabel(d: number | undefined): string {
  return d === undefined ? '-' : `${d} hari`
}

export function relativeDaysLabel(n: number): string {
  if (n <= 0) return 'hari ini'
  if (n === 1) return 'kemarin'
  if (n < 30) return `${n} hari lalu`
  if (n < 365) return `${Math.floor(n / 30)} bln lalu`
  return `${Math.floor(n / 365)} thn lalu`
}

export function lastSoldLine(daysSinceSale: number | undefined): string {
  return daysSinceSale === undefined ? 'belum pernah terjual' : `terjual ${relativeDaysLabel(daysSinceSale)}`
}

/**
 * "Hanya stok mati" narrows the rows only once the health read has answered: while it loads or after it fails
 * nothing is known to be dead, so the list stays whole instead of reading as "no dead stock".
 */
export function visibleStockRows<T extends { productId: string; variantSize: string }>(
  rows: readonly T[],
  index: ReadonlyMap<string, StockHealthRow>,
  onlyDead: boolean,
  healthLoaded: boolean,
): readonly T[] {
  if (!onlyDead || !healthLoaded) return rows
  return rows.filter((r) => index.get(encodeSku(r))?.dead)
}
