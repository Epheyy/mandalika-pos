const GROUPED = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })

/** "1.250": id-ID grouping, whole numbers only. */
export function formatCount(n: number): string {
  return GROUPED.format(n)
}

/** "1.250 produk": id-ID grouping, the noun never changes for plural. */
export function countLabel(n: number, noun: string): string {
  return `${GROUPED.format(n)} ${noun}`
}
