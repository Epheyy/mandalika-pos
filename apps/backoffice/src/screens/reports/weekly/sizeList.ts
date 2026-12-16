import type { BottleSize } from '@mandalika/api'

export interface SizeRow {
  size: string
  variantCount: number
  /** Undefined = belum diatur. */
  countsAsBottle?: boolean
  /** No sellable product carries this size (variant count 0): it only shows up on the month's sales lines. */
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

/** The rows in the order the screen opened with; a size not in it goes last. A row never moves because of a choice, so a second click cannot hit the next size. */
export function keepOrder(rows: readonly SizeRow[], order: readonly string[] | null): SizeRow[] {
  if (!order) return [...rows]
  const at = (s: string) => {
    const i = order.indexOf(s)
    return i === -1 ? order.length : i
  }
  return [...rows].sort((a, b) => at(a.size) - at(b.size))
}
