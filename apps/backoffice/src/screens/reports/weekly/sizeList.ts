import type { BottleSize } from '@mandalika/api'

export interface SizeRow {
  size: string
  variantCount: number
  /** Undefined = belum diatur. */
  countsAsBottle?: boolean
  /** Variant count 0: no variant has this size (for example a size seen only on sale lines, or a seeded one). */
  onlyInSales: boolean
}

const byName = new Intl.Collator('id', { numeric: true, sensitivity: 'base' })

/**
 * The size list: every size the server returns (a size that has a setting but no product is in it with variant count
 * 0) plus the month's unclassified sizes that are not in it, so each size the warning names can be set.
 * Sizes without a setting come first, then by name.
 */
export function sizeRows(list: readonly BottleSize[], unclassified: readonly string[]): SizeRow[] {
  const known = new Set(list.map((s) => s.size))
  const extras = unclassified.filter((s, i) => !known.has(s) && unclassified.indexOf(s) === i)
  const rows: SizeRow[] = [
    ...list.map((s) => ({ size: s.size, variantCount: s.variantCount, countsAsBottle: s.countsAsBottle, onlyInSales: s.variantCount === 0 })),
    ...extras.map((size) => ({ size, variantCount: 0, countsAsBottle: undefined, onlyInSales: true })),
  ]
  const unsetFirst = (r: SizeRow) => (r.countsAsBottle === undefined ? 0 : 1)
  return rows.sort((a, b) => unsetFirst(a) - unsetFirst(b) || byName.compare(a.size, b.size))
}

/**
 * Put sizes that arrived after the screen opened into its fixed order: after the last size that has no setting yet
 * (they are unset too), so nothing already shown moves. Sizes already in the order are left alone.
 */
export function addToOrder(order: readonly string[], arrived: readonly string[], isUnset: (size: string) => boolean): string[] {
  const fresh = arrived.filter((s, i) => !order.includes(s) && arrived.indexOf(s) === i)
  if (fresh.length === 0) return [...order]
  const lastUnset = order.reduce((at, s, i) => (isUnset(s) ? i : at), -1)
  return [...order.slice(0, lastUnset + 1), ...fresh, ...order.slice(lastUnset + 1)]
}

/** The rows in the order the screen opened with; a size not in it goes last. A row never moves because of a choice, so a second click cannot hit the next size. */
export function keepOrder(rows: readonly SizeRow[], order: readonly string[] | null): SizeRow[] {
  if (!order) return [...rows]
  const at = (s: string) => {
    const i = order.indexOf(s)
    return i === -1 ? order.length : i
  }
  return [...rows].sort((a, b) => at(a.size) - at(b.size))
}
