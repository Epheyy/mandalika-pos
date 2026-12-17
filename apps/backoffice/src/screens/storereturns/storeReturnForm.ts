import type { StoreReturnCheckInInput, StoreReturnInput, StoreReturnReasonCode } from '@mandalika/api'

export interface FormLine {
  productId: string
  productName: string
  variantSize: string
  qty: string
  reasonCode: StoreReturnReasonCode | ''
  note: string
}

/** Server cap on a line note (write.maxStoreReturnLineNoteRunes). */
export const MAX_LINE_NOTE_LEN = 500
/** Server cap on the document note (write.MaxRequisitionNoteRunes). */
export const MAX_NOTE_LEN = 1000

const parseCount = (t: string): number | null => (/^\d+$/.test(t.trim()) && Number.isSafeInteger(Number(t)) ? Number(t) : null)

/** Mirrors the server's texts (R9) for one line; null when the line is fine. */
export function invalidField(l: FormLine) {
  const qty = parseCount(l.qty)
  if (qty === null || qty <= 0) return 'qty'
  if (l.reasonCode === '') return 'reason'
  if (l.reasonCode === 'other' && l.note.trim() === '') return 'note'
  return null
}

export function lineError(l: FormLine): string | null {
  switch (invalidField(l)) {
    case 'qty': return 'Jumlah harus bilangan bulat lebih dari 0.'
    case 'reason': return 'Alasan retur tidak valid.'
    case 'note': return 'Alasan lainnya wajib diisi catatan.'
    default: return null
  }
}

/** Callers validate with lineError first; an unparsable qty becomes 0 and is refused by the server. */
export function buildStoreReturnBody(form: { warehouseId: string; note: string; lines: readonly FormLine[] }): StoreReturnInput {
  const note = form.note.trim()
  return {
    warehouseId: form.warehouseId,
    ...(note ? { note } : {}),
    lines: form.lines.map((l) => {
      const lineNote = l.note.trim()
      return {
        productId: l.productId,
        variantSize: l.variantSize,
        qty: parseCount(l.qty) ?? 0,
        reasonCode: l.reasonCode as StoreReturnReasonCode,
        ...(lineNote ? { note: lineNote } : {}),
      }
    }),
  }
}

// ---- warehouse check-in ----------------------------------------------------------------------------------

export interface CheckInRow {
  lineId: string
  sent: number
  good: string
  damaged: string
  missing: string
}

export const CHECK_IN_SUM_ERROR = 'harus sama dengan jumlah dikirim'
export const CHECK_IN_NEGATIVE_ERROR = 'tidak boleh negatif'

/** Live sum check of one row: Baik + Rusak + Hilang must equal the quantity sent. */
export function checkInLineError(sent: number, v: { good: number; damaged: number; missing: number }): string | null {
  if (v.good < 0 || v.damaged < 0 || v.missing < 0) return CHECK_IN_NEGATIVE_ERROR
  return v.good + v.damaged + v.missing === sent ? null : CHECK_IN_SUM_ERROR
}

const num = (t: string): number => (t.trim() === '' ? 0 : Number(t))

/** Error of a row as typed (strings); a non-integer counts as a sum failure. */
export function checkInRowError(r: CheckInRow): string | null {
  const vals = [r.good, r.damaged, r.missing].map(num)
  if ([r.good, r.damaged, r.missing].some(v => !/^-?\d+$/.test(v.trim())) || vals.some(v => !Number.isSafeInteger(v))) {
    return 'harus diisi dengan bilangan bulat'
  }
  return checkInLineError(r.sent, { good: vals[0], damaged: vals[1], missing: vals[2] })
}

/** One document-level note is required when any line has Rusak or Hilang above zero (R11). */
export function checkInNeedsNote(rows: readonly CheckInRow[]): boolean {
  return rows.some((r) => num(r.damaged) > 0 || num(r.missing) > 0)
}

export function buildCheckInBody(rows: readonly CheckInRow[], note: string): StoreReturnCheckInInput {
  const n = note.trim()
  return {
    ...(n ? { note: n } : {}),
    lines: rows.map((r) => ({ lineId: r.lineId, goodQty: num(r.good), damagedQty: num(r.damaged), missingQty: num(r.missing) })),
  }
}
