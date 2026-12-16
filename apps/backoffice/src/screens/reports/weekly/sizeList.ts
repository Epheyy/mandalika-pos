import type { BottleSize } from '@mandalika/api'

export interface SizeRow {
  size: string
  variantCount: number
  /** Undefined = belum diatur. */
  countsAsBottle?: boolean
  /** A size the month's sales name but no sellable product carries (variant count 0). */
  onlyInSales: boolean
}

const byName = new Intl.Collator('id', { numeric: true, sensitivity: 'base' })

/**
 * The size list: every size on a product plus the month's unclassified sizes that are not in it, so each size the
 * warning names can be set. `settled` remembers choices made here for those extras (the server list never carries them).
 * Sizes without a setting come first, then by name.
 */
export function sizeRows(list: readonly BottleSize[], unclassified: readonly string[], settled: Readonly<Record<string, boolean>> = {}): SizeRow[] {
  const known = new Set(list.map((s) => s.size))
  const extras = unclassified.filter((s, i) => !known.has(s) && unclassified.indexOf(s) === i)
  const rows: SizeRow[] = [
    ...list.map((s) => ({ size: s.size, variantCount: s.variantCount, countsAsBottle: s.countsAsBottle, onlyInSales: false })),
    ...extras.map((size) => ({ size, variantCount: 0, countsAsBottle: settled[size], onlyInSales: true })),
  ]
  const unsetFirst = (r: SizeRow) => (r.countsAsBottle === undefined ? 0 : 1)
  return rows.sort((a, b) => unsetFirst(a) - unsetFirst(b) || byName.compare(a.size, b.size))
}
