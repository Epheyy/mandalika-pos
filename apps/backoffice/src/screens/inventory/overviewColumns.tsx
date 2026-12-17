import { ArrowDown } from 'lucide-react'
import type { InventoryOverviewLocation, InventoryOverviewRow } from '@mandalika/api'
import type { Column } from '../../ui/DataTable'
import { visibleTotal } from '../../lib/matrixTotals'

// Capped so several location columns show before the matrix scrolls; a long name wraps, the SKU stays in one piece.
const VARIANT_COL_WIDTH = 260

/** A below-PAR stock in one of the shown locations (a hidden location's red number never counts). */
export const hasBelowPar = (row: InventoryOverviewRow, locationIds: readonly string[]) =>
  row.cells.some((c) => c.belowPar === true && locationIds.includes(c.locationId))

/** The matrix columns: the sticky variant, one stock column per shown location, then the total. */
export function matrixColumns(locations: readonly InventoryOverviewLocation[], allLocationCount: number): Column<InventoryOverviewRow>[] {
  const locationIds = locations.map((l) => l.id)
  // A kind filter hides columns; the Total then sums what is shown and the server total (every location) moves to a sub-label.
  const filtered = locations.length < allLocationCount
  return [
    {
      id: 'variant',
      header: 'Varian / SKU',
      sticky: true,
      width: VARIANT_COL_WIDTH,
      cell: (row) => (
        <span className="inventory-variant text-sm text-ink-700">
          <span className="font-bold text-ink-900">
            {row.productName} {row.variantSize}
          </span>
          {row.sku && <span className="inventory-sku">{row.sku}</span>}
        </span>
      ),
    },
    ...locations.map((loc): Column<InventoryOverviewRow> => ({
      id: `loc-${loc.id}`,
      header: loc.name,
      align: 'right',
      cell: (row) => {
        const cell = row.cells.find((c) => c.locationId === loc.id)
        // Red alone is not a signal: the hidden text says it for screen readers, a legend above the table for everyone.
        return cell?.belowPar === true ? (
          <span className="inventory-below inline-flex items-center gap-1 font-semibold text-danger">
            <ArrowDown size={14} aria-hidden="true" />
            <span className="sr-only">Di bawah PAR: </span>
            {cell.stock}
          </span>
        ) : (
          <span className="text-ink-700">{cell?.stock ?? 0}</span>
        )
      },
    })),
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      cell: (row) => (
        <span className="font-bold text-ink-900">
          {filtered ? visibleTotal(row.cells, locationIds, (c) => c.stock) : row.total}
          {filtered && <span className="block whitespace-nowrap text-xs font-normal text-ink-700">Semua lokasi: {row.total}</span>}
        </span>
      ),
    },
  ]
}
