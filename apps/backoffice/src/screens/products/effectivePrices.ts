/** Bundle price table: a standard price per size and optional per-line prices per size. */
export type PriceTable = { standard: Record<string, number>; lines: Record<string, Record<string, number>> }

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/**
 * The prices an outlet of a price group charges. Twin of Go `bundles.Effective` (both read
 * effective_golden.json): a group size replaces Standar's standard price and every Standar line
 * price for that size; the group's line prices then apply on top. A group size Standar does not
 * price, and a group line price for a size that was not applied, are ignored. Pure: inputs are
 * never mutated and no empty inner map is returned.
 */
export function effectivePrices(standar: PriceTable, group: PriceTable | null): PriceTable {
  const standard: Record<string, number> = { ...standar.standard }
  const lines: Record<string, Record<string, number>> = {}
  for (const [line, sizes] of Object.entries(standar.lines)) {
    if (Object.keys(sizes).length === 0) continue
    lines[line] = { ...sizes }
  }
  if (!group) return { standard, lines }

  const applied = new Set<string>()
  for (const [size, price] of Object.entries(group.standard)) {
    if (price <= 0 || !((standar.standard[size] ?? 0) > 0)) continue
    applied.add(size)
    standard[size] = price
    for (const [line, sizes] of Object.entries(lines)) {
      delete sizes[size]
      if (Object.keys(sizes).length === 0) delete lines[line]
    }
  }
  for (const [line, sizes] of Object.entries(group.lines)) {
    for (const [size, price] of Object.entries(sizes)) {
      if (price <= 0 || !applied.has(size)) continue
      lines[line] = { ...lines[line], [size]: price }
    }
  }
  return { standard, lines }
}

/** Twin of Go `Prices.PriceFor`: the line price when set, else the standard one; null when the size has no standard price. */
export function priceFor(p: PriceTable, line: string, size: string): number | null {
  const std = own(p.standard, size) ? p.standard[size] : undefined
  if (std === undefined || std <= 0) return null
  const lp = own(p.lines, line) && own(p.lines[line], size) ? p.lines[line][size] : undefined
  return lp !== undefined && lp > 0 ? lp : std
}
