import type { InventoryOverviewLocation, InventoryOverviewRow } from '@mandalika/api'
import type { Column } from '../../ui/DataTable'
import { visibleTotal } from '../../lib/matrixTotals'

const VARIANT_COL_WIDTH = 320

export const hasBelowPar = (row: InventoryOverviewRow) => row.cells.some((c) => c.belowPar === true)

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
        <span className="text-sm whitespace-nowrap text-ink-700">
          <span className="font-bold text-ink-900">
            {row.productName} {row.variantSize}
          </span>
          {row.sku && ` · ${row.sku}`}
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
          <span className="font-bold text-red-600">
            <span className="sr-only">Di bawah PAR: </span>
            {cell.stock}
          </span>
        ) : (
          <span className="text-gray-700">{cell?.stock ?? 0}</span>
        )
      },
    })),
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      cell: (row) => (
        <span className="font-bold text-gray-900">
          {filtered ? visibleTotal(row.cells, locationIds, (c) => c.stock) : row.total}
          {filtered && <span className="block text-[11px] font-normal text-gray-400">Semua lokasi: {row.total}</span>}
        </span>
      ),
    },
  ]
}
