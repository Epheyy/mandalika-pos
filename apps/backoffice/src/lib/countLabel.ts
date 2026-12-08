const GROUPED = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })

/** "1.250 produk": id-ID grouping, the noun never changes for plural. */
export function countLabel(n: number, noun: string): string {
  return `${GROUPED.format(n)} ${noun}`
}
