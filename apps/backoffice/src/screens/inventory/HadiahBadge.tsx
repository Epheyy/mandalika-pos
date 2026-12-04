import type { StockMovementRow } from '@mandalika/api'
import { StatusBadge } from '../../ui/StatusBadge'

/** The Hadiah mark of a Kartu Stok row: a spin wheel prize reads "Hadiah spin wheel", the per-sale giveaway "Hadiah". */
export function HadiahBadge({ m }: { m: Pick<StockMovementRow, 'isGiveaway' | 'isSpinPrize'> }) {
  if (m.isSpinPrize) return <StatusBadge tone="reward" label="Hadiah spin wheel" />
  return m.isGiveaway ? <StatusBadge tone="reward" label="Hadiah" /> : null
}
