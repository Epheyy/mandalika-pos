import type { StockIoDocument, WarehouseStockRow } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { OUTLET_TIMEZONES } from '../../lib/businessDay'
import { STOCK_IO_DIRECTION, STOCK_IO_REASON } from '../../lib/labels/stockIo'
import { labelOf } from '../../lib/labels/types'
import { encodeSku } from '../inventory/kartuStokUrl'
import { lastCountedLabel } from '../inventory/lastCounted'

export interface StockSheetRow {
  product: string
  size: string
  sku: string
  stock: number
  lastCounted: string
}

export interface DocumentSheetRow {
  product: string
  size: string
  sku: string
  direction: 'Masuk' | 'Keluar'
  reason: string
  qty: number
  note: string
}

/** One printed row per shown stock row, in the view's order. */
export function stockSheetRows(
  rows: readonly WarehouseStockRow[],
  /** null = the last-counted data is unavailable (loading or never loaded): every row prints `—`. */
  lastCounted: Map<string, string> | null,
  zone: string,
  nowIso: string,
): StockSheetRow[] {
  return rows.map((r) => ({
    product: r.productName,
    size: r.variantSize,
    sku: r.sku || '—',
    stock: r.stock,
    lastCounted: lastCounted === null ? '—' : lastCountedLabel(lastCounted.get(encodeSku(r)), zone, nowIso),
  }))
}

/** One printed row per document line, in line order. */
export function documentSheetRows(doc: StockIoDocument): DocumentSheetRow[] {
  return doc.lines.map((l) => ({
    product: l.productName ?? l.productId,
    size: variantLabel(l.variantSize),
    sku: l.sku || '—',
    direction: l.direction === 'in' ? STOCK_IO_DIRECTION.in.label : STOCK_IO_DIRECTION.out.label,
    reason: l.reasonCode ? labelOf(STOCK_IO_REASON, l.reasonCode).label : '—',
    qty: l.qty,
    note: l.note ?? '',
  }))
}

/** WIB, WITA or WIT; an unknown zone reads as WIB like the rest of the Backoffice. */
export function zoneAbbreviation(zone: string): string {
  return (OUTLET_TIMEZONES.find((z) => z.value === zone) ?? OUTLET_TIMEZONES[0]).label
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `DD/MM/YYYY HH:mm WIB`: the instant read on the outlet's (fixed-offset) clock. */
export function printedAtLabel(nowIso: string, zone: string): string {
  const offset = (OUTLET_TIMEZONES.find((z) => z.value === zone) ?? OUTLET_TIMEZONES[0]).offsetHours
  const d = new Date(Date.parse(nowIso) + offset * 3_600_000)
  const date = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${zoneAbbreviation(zone)}`
}
