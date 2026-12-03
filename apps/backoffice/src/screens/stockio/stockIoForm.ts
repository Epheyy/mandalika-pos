import type { Outlet, StockIoDirection, StockIoInput, StockIoReasonCode } from '@mandalika/api'
import { DEFAULT_TIMEZONE, dayInZone } from '../../lib/businessDay'

/** Valid reasons per direction, in the order the dropdown shows them (spec 5.2). */
export const REASONS_BY_DIRECTION: Readonly<Record<StockIoDirection, readonly StockIoReasonCode[]>> = {
  in: ['factory_delivery', 'warranty', 'found', 'data_entry', 'other'],
  out: ['damaged', 'expired', 'lost', 'tester_sample', 'gift_promo', 'data_entry', 'other'],
}

/** Server cap (write.MaxReceiptQty). */
const MAX_QTY = 1_000_000
const FREE_REASONS: readonly StockIoReasonCode[] = ['factory_delivery', 'warranty']
/** Server cap on the document note and each line note, in characters. */
export const MAX_NOTE_LEN = 500

/**
 * The outlet's timezone from the outlets list, or null while it is still unknown (list not loaded yet).
 * A failed load or an outlet missing from the list falls back to Asia/Jakarta, as the server does for a missing zone.
 */
export function resolveOutletZone(outlets: readonly Pick<Outlet, 'id' | 'timezone'>[] | undefined, outletId: string, loadFailed: boolean): string | null {
  if (!outlets) return loadFailed ? DEFAULT_TIMEZONE : null
  return outlets.find((o) => o.id === outletId)?.timezone ?? DEFAULT_TIMEZONE
}

/** The document date is before today (outlet zone); both are YYYY-MM-DD, so string order is day order. */
export function isBackdated(transactionDate: string, today: string): boolean {
  return transactionDate < today
}

/** Shown under a past date and on a draft that would be sent with one. */
export const BACKDATED_HINT = 'Tanggal lampau: dokumen menunggu persetujuan.'

/** A draft's date is before today in the outlet zone; false while the zone is still unknown, so no wrong hint shows. */
export function isDraftBackdated(transactionDate: string, zone: string | null, nowIso: string): boolean {
  if (zone === null) return false
  return isBackdated(transactionDate, dayInZone(nowIso, zone))
}

/**
 * Twin of the server's stockIONeedsApproval: a backdated document always waits; otherwise, with the setting on,
 * any reason beyond a free one makes the document wait.
 */
export function needsApproval(approvalOn: boolean, lines: ReadonlyArray<{ reasonCode: StockIoReasonCode | '' }>, backdated = false): boolean {
  if (backdated) return true
  if (!approvalOn) return false
  return lines.some((l) => l.reasonCode === '' || !FREE_REASONS.includes(l.reasonCode))
}

/**
 * The form's approval preview: the twin treats a blank reason as non-free, so the form only offers it the lines
 * that already have a reason (a half-filled row must not flash the notice).
 */
export function approvalPreview(
  approvalOn: boolean,
  lines: ReadonlyArray<{ reasonCode: StockIoReasonCode | '' }>,
  backdated = false,
): boolean {
  return needsApproval(approvalOn, lines.filter((l) => l.reasonCode !== ''), backdated)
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
  if (Array.from(l.note).length > MAX_NOTE_LEN) return 'catatan terlalu panjang'
  return null
}

/** Server text for a repeated (product, size, direction, reason) line; lines with no reason yet are not compared. */
export function duplicateLineError(lines: readonly FormLine[]): string | null {
  const seen = new Set<string>()
  for (const l of lines) {
    if (l.reasonCode === '') continue
    const k = JSON.stringify([l.productId, l.variantSize, l.direction, l.reasonCode])
    if (seen.has(k)) return 'baris dobel: produk, ukuran, arah dan alasan sama'
    seen.add(k)
  }
  return null
}

export function overStockWarning(l: FormLine): string | null {
  if (l.direction !== 'out') return null
  const qty = parseQty(l.qty)
  if (qty === null || qty <= l.stockNow) return null
  return `Qty keluar melebihi stok kini (${l.stockNow}). Stok akan minus.`
}

/** Shown under a damaged/expired write-out: stock that goes back to the warehouse belongs in a Retur ke Gudang. */
export const RETURN_HINT = 'Barang dikirim balik ke gudang? Pakai Retur ke Gudang.'

export function returnHint(direction: StockIoDirection, reasonCode: StockIoReasonCode | ''): string | null {
  return direction === 'out' && (reasonCode === 'damaged' || reasonCode === 'expired') ? RETURN_HINT : null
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
export function toInput(note: string, lines: readonly FormLine[], transactionDate: string): StockIoInput {
  const docNote = note.trim()
  return {
    ...(docNote ? { note: docNote } : {}),
    transactionDate,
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
