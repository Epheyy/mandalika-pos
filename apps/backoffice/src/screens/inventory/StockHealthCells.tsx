import type { StockHealthRow } from '@mandalika/api'
import { Badge } from '../../ui/Badge'
import { avgDailyLabel, daysOfInventoryLabel, inTransitLabel, lastSoldLine } from './stockHealth'

interface HealthCellProps {
  /** A row missing from the health read reads as in transit 0, avg 0, never sold, not dead. */
  health: StockHealthRow | undefined
  /** False while the health read has not answered (or failed): the cell shows — instead of an error. */
  loaded: boolean
}

export function InTransitCell({ health, loaded }: HealthCellProps) {
  return (
    <td className="px-3 py-3 text-sm text-gray-500 whitespace-nowrap">
      {loaded ? inTransitLabel(health?.inTransit) : '—'}
    </td>
  )
}

/** The dead-stock chip, placed after the product name. */
export function StokMatiChip({ dead }: { dead: boolean | undefined }) {
  return dead ? <Badge tone="warning" className="shrink-0 whitespace-nowrap">Stok mati</Badge> : null
}

/** Days of inventory with `<avg> · <last sold>` beneath. */
export function DaysOfInventoryCell({ health, loaded }: HealthCellProps) {
  if (!loaded) return <td className="px-3 py-3 text-sm text-gray-500">—</td>
  return (
    <td className="px-3 py-3">
      <div className="text-sm text-gray-900 whitespace-nowrap">
        {daysOfInventoryLabel(health?.daysOfInventory)}
      </div>
      <div className="text-xs text-gray-500 whitespace-nowrap">{avgDailyLabel(health?.soldLast30 ?? 0, health?.sellingDays ?? 1)}</div>
      <div className="text-xs text-gray-500 whitespace-nowrap">{lastSoldLine(health?.daysSinceSale)}</div>
    </td>
  )
}
