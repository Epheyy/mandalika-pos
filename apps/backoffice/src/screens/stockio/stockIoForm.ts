import type { StockIoDirection, StockIoInput, StockIoReasonCode } from '@mandalika/api'

/** Valid reasons per direction, in the order the dropdown shows them (spec 5.2). */
export const REASONS_BY_DIRECTION: Readonly<Record<StockIoDirection, readonly StockIoReasonCode[]>> = {
  in: ['factory_delivery', 'warranty', 'found', 'data_entry', 'other'],
  out: ['damaged', 'expired', 'lost', 'tester_sample', 'gift_promo', 'data_entry', 'other'],
}

/** Server cap (write.MaxReceiptQty). */
const MAX_QTY = 1_000_000
const FREE_REASONS: readonly string[] = ['factory_delivery', 'warranty']

/** Twin of the server's stockIONeedsApproval: with the setting on, any reason beyond a free one makes the document wait. */
export function needsApproval(approvalOn: boolean, lines: ReadonlyArray<{ reasonCode: StockIoReasonCode | '' }>): boolean {
  if (!approvalOn) return false
  return lines.some((l) => !FREE_REASONS.includes(l.reasonCode))
}

export interface FormLine {
  key: string
  productId: string
  variantSize: string
  productName: string
  stockNow: number
  direction: StockIoDirection
  qty: string
  reasonCode: StockIoReasonCode | ''
  note: string
}

function parseQty(qty: string): number | null {
  const t = qty.trim()
  if (!/^\d+$/.test(t)) return null
  return Number(t)
}

/** Mirrors write/stockio_rules.go validation texts; null when the line is fine. */
export function lineError(l: FormLine): string | null {
  const qty = parseQty(l.qty)
  if (qty === null || qty <= 0) return 'jumlah harus bilangan bulat lebih dari 0'
  if (qty > MAX_QTY) return 'jumlah melebihi batas maksimum'
  if (l.reasonCode === '' || !REASONS_BY_DIRECTION[l.direction].includes(l.reasonCode)) return 'alasan tidak sesuai dengan arah'
  if (l.reasonCode === 'other' && l.note.trim() === '') return 'alasan Lainnya wajib diisi catatan'
  return null
}

export function overStockWarning(l: FormLine): string | null {
  if (l.direction !== 'out') return null
  const qty = parseQty(l.qty)
  if (qty === null || qty <= l.stockNow) return null
  return `Qty keluar melebihi stok kini (${l.stockNow}). Stok akan minus.`
}

export function isGiftHint(l: FormLine): boolean {
  return l.direction === 'out' && l.reasonCode === 'gift_promo'
}

export function totals(lines: readonly FormLine[]): { inQty: number; outQty: number } {
  let inQty = 0
  let outQty = 0
  for (const l of lines) {
    const qty = parseQty(l.qty)
    if (qty === null) continue
    if (l.direction === 'in') inQty += qty
    else outQty += qty
  }
  return { inQty, outQty }
}

/** Callers validate with lineError first; an unparsable qty becomes 0 and is refused by the server. */
export function toInput(note: string, lines: readonly FormLine[]): StockIoInput {
  const docNote = note.trim()
  return {
    ...(docNote ? { note: docNote } : {}),
    lines: lines.map((l) => {
      const lineNote = l.note.trim()
      return {
        productId: l.productId,
        variantSize: l.variantSize,
        direction: l.direction,
        qty: parseQty(l.qty) ?? 0,
        reasonCode: l.reasonCode as StockIoReasonCode,
        ...(lineNote ? { note: lineNote } : {}),
      }
    }),
  }
}

/** A new line with the direction switched; a reason not valid for it is cleared. */
export function withDirection(l: FormLine, d: StockIoDirection): FormLine {
  const keep = l.reasonCode !== '' && REASONS_BY_DIRECTION[d].includes(l.reasonCode)
  return { ...l, direction: d, reasonCode: keep ? l.reasonCode : '' }
}
