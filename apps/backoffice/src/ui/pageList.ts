/** Pages shown around the current one before the list collapses to "…". */
const SIBLINGS = 1

/** The page numbers to show: first, last and the current page with its neighbours; gaps become 'gap'.
 *  Exported for tests. pageList(1, 13) = 1 2 … 13; pageList(7, 13) = 1 … 6 7 8 … 13. */
export function pageList(page: number, totalPages: number): Array<number | 'gap'> {
  const last = Math.max(1, totalPages)
  const current = Math.min(Math.max(page, 1), last)
  const wanted = new Set<number>([1, last])
  for (let p = current - SIBLINGS; p <= current + SIBLINGS; p++) if (p >= 1 && p <= last) wanted.add(p)
  const sorted = [...wanted].sort((a, b) => a - b)
  const out: Array<number | 'gap'> = []
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1]
    if (prev !== undefined && p - prev === 2) out.push(prev + 1) // a one-page hole reads better as the page itself
    else if (prev !== undefined && p - prev > 2) out.push('gap')
    out.push(p)
  })
  return out
}
