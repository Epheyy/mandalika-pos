import type { StockHealthRow } from '@mandalika/api'
import { Badge } from '../../ui/Badge'
import { avgDailyLabel, daysOfInventoryLabel, inTransitLabel, lastSoldLine } from './stockHealth'

interface HealthCellProps {
  /** A row missing from the health read reads as in transit 0, avg 0, never sold, not dead. */
  health: StockHealthRow | undefined
  /** False while the health read has not answered (or failed): the cell shows — instead of an error. */
  loaded: boolean
}

/** Cell content (the DataTable owns the `<td>`): units in transit, or — while the health read has not answered. */
export function InTransitCell({ health, loaded }: HealthCellProps) {
  return <span className="text-sm text-ink-700 whitespace-nowrap">{loaded ? inTransitLabel(health?.inTransit) : '—'}</span>
}

/** The dead-stock chip, placed after the product name. */
export function StokMatiChip({ dead }: { dead: boolean | undefined }) {
  return dead ? <Badge tone="warning" className="shrink-0 whitespace-nowrap">Stok mati</Badge> : null
}

/** Days of inventory with `<avg> · <last sold>` beneath (two lines, so a row stays compact). */
export function DaysOfInventoryCell({ health, loaded }: HealthCellProps) {
  if (!loaded) return <span className="text-sm text-ink-700">—</span>
  return (
    <span className="block">
      <span className="block whitespace-nowrap text-sm text-ink-900">{daysOfInventoryLabel(health?.daysOfInventory)}</span>
      <span className="block text-xs text-ink-700">
        {avgDailyLabel(health?.soldLast30 ?? 0, health?.sellingDays ?? 1)} · {lastSoldLine(health?.daysSinceSale)}
      </span>
    </span>
  )
}
