import type { StockHealthRow, WarehouseStockRow } from '@mandalika/api'
import { SlidersHorizontal } from 'lucide-react'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { fieldClass } from '../../ui/Field'
import type { Column } from '../../ui/DataTable'
import { DaysOfInventoryCell, InTransitCell, StokMatiChip } from './StockHealthCells'
import { encodeSku } from './kartuStokUrl'
import { lastCountedLabel } from './lastCounted'

export const stockRowKey = (productId: string, variantSize: string) => `${productId}|${variantSize}`

// Capped so the stock columns show before the table scrolls at 1024 px; a long name wraps, the SKU stays in one piece.
const VARIANT_COL_WIDTH = 240
// A SKU up to this long stays in one piece; a longer one may break anywhere so it cannot widen the column.
const SKU_KEEP_TOGETHER_MAX = 24

export interface LocationStockColumnsContext {
  isOutlet: boolean
  healthIdx: ReadonlyMap<string, StockHealthRow>
  healthLoaded: boolean
  /** Null = the last-counted read has not answered: the column reads — (never "Belum pernah"). */
  lastIdx: ReadonlyMap<string, string> | null
  zone: string
  nowIso: string
  stockBadgeTone: (row: WarehouseStockRow) => 'danger' | 'neutral'
  saveLevel: (kind: 'par' | 'max', row: WarehouseStockRow, input: HTMLInputElement) => void
  onAction: (row: WarehouseStockRow) => void
}

const levelInput = (
  kind: 'par' | 'max',
  r: WarehouseStockRow,
  save: LocationStockColumnsContext['saveLevel'],
) => {
  const value = kind === 'par' ? r.parLevel : r.maxLevel
  return (
    <input
      key={`${stockRowKey(r.productId, r.variantSize)}|${value ?? ''}`}
      type="number"
      min={0}
      step={1}
      defaultValue={value ?? ''}
      placeholder="—"
      aria-label={kind === 'par' ? 'PAR level stok' : 'Maks stok'}
      onBlur={(e) => void save(kind, r, e.currentTarget)}
      className={`${fieldClass} ml-auto block h-9 w-16! min-w-16 px-2! py-0! text-right`}
    />
  )
}

/** The single-location stock columns: the sticky variant first, numbers right-aligned, one line per row where it can. */
export function locationStockColumns(ctx: LocationStockColumnsContext): Column<WarehouseStockRow>[] {
  const { isOutlet, healthIdx, healthLoaded } = ctx
  const healthOf = (r: WarehouseStockRow) => healthIdx.get(encodeSku(r))
  const columns: Column<WarehouseStockRow>[] = [
    {
      id: 'variant',
      header: 'Varian / SKU',
      sticky: true,
      width: VARIANT_COL_WIDTH,
      cell: (r) => (
        <span className="text-sm text-ink-700">
          <span className="font-bold text-ink-900">
            {r.productName} {r.variantSize}
          </span>
          <span className={r.sku && r.sku.length > SKU_KEEP_TOGETHER_MAX ? 'font-mono [overflow-wrap:anywhere]' : 'font-mono whitespace-nowrap'}>
            {` · ${r.sku || '—'}`}
          </span>
          {isOutlet && healthLoaded && (
            <span className="ml-2 inline-block align-middle">
              <StokMatiChip dead={healthOf(r)?.dead} />
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'stock',
      header: 'Stok',
      align: 'right',
      cell: (r) => <Badge tone={ctx.stockBadgeTone(r)}>{r.stock}</Badge>,
    },
    {
      id: 'inTransit',
      header: 'Dalam perjalanan',
      align: 'right',
      width: 110,
      cell: (r) => <InTransitCell health={healthOf(r)} loaded={healthLoaded} />,
    },
  ]
  if (isOutlet) {
    columns.push(
      {
        id: 'days',
        header: 'Hari persediaan',
        align: 'right',
        cell: (r) => <DaysOfInventoryCell health={healthOf(r)} loaded={healthLoaded} />,
      },
      {
        id: 'lastCounted',
        header: 'Terakhir dihitung',
        width: 110,
        cell: (r) => (
          <span className="text-sm text-ink-700">
            {ctx.lastIdx === null ? '—' : lastCountedLabel(ctx.lastIdx.get(encodeSku(r)), ctx.zone, ctx.nowIso)}
          </span>
        ),
      },
      { id: 'par', header: 'PAR', align: 'right', width: 96, cell: (r) => levelInput('par', r, ctx.saveLevel) },
      { id: 'max', header: 'Maks', align: 'right', width: 96, cell: (r) => levelInput('max', r, ctx.saveLevel) },
    )
  }
  columns.push({
    id: 'action',
    header: 'Aksi',
    align: 'right',
    nowrap: true,
    cell: (r) => (
      <Button
        variant="ghost"
        size="sm"
        icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
        onClick={() => ctx.onAction(r)}
        aria-label={isOutlet ? 'Stok masuk/keluar' : undefined}
        title={isOutlet ? 'Stok masuk/keluar' : undefined}
      >
        {isOutlet ? <span className="hidden min-[1440px]:inline">Stok masuk/keluar</span> : 'Penyesuaian'}
      </Button>
    ),
  })
  return columns
}
