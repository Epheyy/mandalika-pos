import type { LastCountedRow } from '@mandalika/api'
import { dayInZone } from '../../lib/businessDay'
import { encodeSku } from './kartuStokUrl'

const MS_PER_DAY = 86_400_000

/** Last completed count per SKU, keyed like the Kartu Stok link (`<productId>|<variantSize>`). */
export function lastCountedIndex(rows: readonly LastCountedRow[]): Map<string, string> {
  return new Map(rows.map((r) => [encodeSku(r), r.lastCountedAt]))
}

/** Whole calendar days between two instants, both read as days in `zone`. */
export function daysSince(iso: string, zone: string, nowIso: string): number {
  const from = Date.parse(`${dayInZone(iso, zone)}T00:00:00Z`)
  const to = Date.parse(`${dayInZone(nowIso, zone)}T00:00:00Z`)
  return Math.round((to - from) / MS_PER_DAY)
}

/** `Belum pernah`, `Hari ini`, or `DD/MM/YYYY · N hari` (outlet-zone day). */
export function lastCountedLabel(iso: string | undefined, zone: string, nowIso: string): string {
  if (!iso) return 'Belum pernah'
  const days = daysSince(iso, zone, nowIso)
  if (days <= 0) return 'Hari ini'
  const [y, m, d] = dayInZone(iso, zone).split('-')
  return `${d}/${m}/${y} · ${days} hari`
}
