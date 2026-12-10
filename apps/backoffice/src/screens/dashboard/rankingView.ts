/** Pure pieces of the "Peringkat produk" card: which rows show, and the expand button's words. */

export type RankOrder = 'top' | 'bottom'

export const RANK_ORDER_OPTIONS: ReadonlyArray<{ value: RankOrder; label: string }> = [
  { value: 'top', label: 'Teratas' },
  { value: 'bottom', label: 'Terbawah' },
]

/** Rows shown before "Tampilkan {n} produk". */
export const RANK_COLLAPSED_ROWS = 4

export interface RankingView<T> {
  rows: T[]
  /** Null when everything already fits (n <= 4): no button. */
  toggleLabel: string | null
}

/** The rows to print for the chosen order, and the button text ("Tampilkan {n} produk" / "Tampilkan lebih sedikit"). */
export function rankingView<T>(top: readonly T[], bottom: readonly T[], order: RankOrder, expanded: boolean): RankingView<T> {
  const all = order === 'top' ? top : bottom
  if (all.length <= RANK_COLLAPSED_ROWS) return { rows: [...all], toggleLabel: null }
  return {
    rows: expanded ? [...all] : all.slice(0, RANK_COLLAPSED_ROWS),
    toggleLabel: expanded ? 'Tampilkan lebih sedikit' : `Tampilkan ${all.length} produk`,
  }
}
