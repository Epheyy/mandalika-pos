/**
 * Field rules for the QA wave E inputs (2026-11-08). Each returns an Indonesian message to show next to the
 * field, or null when the value is fine. The server enforces the same bounds for loyalty, receipt copies and
 * unit cost (backend/internal/write). Opening cash is enforced by the POS field and the direct route only: the
 * sync batch route accepts what a client queued (see HANDOFF 2026-11-08 wave E).
 */

export const MAX_POINTS_PER_THOUSAND = 1000
export const MAX_REDEMPTION_RATE = 100000
export const MIN_RECEIPT_COPIES = 1
export const MAX_RECEIPT_COPIES = 5

export const MIN_VOID_WINDOW_DAYS = 1
export const MAX_VOID_WINDOW_DAYS = 30

export const MIN_LOGIN_HISTORY_DAYS = 30
export const MAX_LOGIN_HISTORY_DAYS = 730
export const MIN_DEAD_STOCK_DAYS = 7
export const MAX_DEAD_STOCK_DAYS = 365
export const MIN_LEAD_TIME_DAYS = 1
export const MAX_LEAD_TIME_DAYS = 60
export const MIN_COVER_DAYS = 1
export const MAX_COVER_DAYS = 90
export const MIN_SAFETY_DAYS = 0
export const MAX_SAFETY_DAYS = 30

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function pointsPerThousandError(v: number | undefined): string | null {
  if (!isNum(v) || v <= 0) return 'Isi angka lebih dari 0.'
  if (v > MAX_POINTS_PER_THOUSAND) return `Paling banyak ${MAX_POINTS_PER_THOUSAND} poin.`
  return null
}

export function redemptionRateError(v: number | undefined): string | null {
  if (!isNum(v) || v <= 0) return 'Isi angka lebih dari 0.'
  if (v > MAX_REDEMPTION_RATE) return `Paling banyak ${MAX_REDEMPTION_RATE.toLocaleString('id-ID')} poin.`
  return null
}

/** Receipt copies: a whole number 1-5; undefined keeps the default of 1. */
export function receiptCopiesError(v: number | null | undefined): string | null {
  if (v === undefined || v === null) return null
  if (!isNum(v) || !Number.isInteger(v) || v < MIN_RECEIPT_COPIES || v > MAX_RECEIPT_COPIES) {
    return `Isi bilangan bulat ${MIN_RECEIPT_COPIES}-${MAX_RECEIPT_COPIES}.`
  }
  return null
}

/** Void window in days: a whole number 1-30 (server: app_settings.void_window_days). */
export function voidWindowError(v: number): string | null {
  if (!isNum(v) || !Number.isInteger(v) || v < MIN_VOID_WINDOW_DAYS || v > MAX_VOID_WINDOW_DAYS) {
    return `Batas waktu pembatalan harus ${MIN_VOID_WINDOW_DAYS}–${MAX_VOID_WINDOW_DAYS} hari.`
  }
  return null
}

/** Login history retention in days: a whole number 30-730 (server: app_settings.login_history_days). */
export function loginHistoryDaysError(v: number): string | null {
  if (!isNum(v) || !Number.isInteger(v) || v < MIN_LOGIN_HISTORY_DAYS || v > MAX_LOGIN_HISTORY_DAYS) return 'Isi 30-730 hari.'
  return null
}

/** Dead-stock cut-off in days: a whole number 7-365 (server: app_settings.dead_stock_days). */
export function deadStockDaysError(v: number): string | null {
  if (!isNum(v) || !Number.isInteger(v) || v < MIN_DEAD_STOCK_DAYS || v > MAX_DEAD_STOCK_DAYS) {
    return `Batas stok mati harus ${MIN_DEAD_STOCK_DAYS}–${MAX_DEAD_STOCK_DAYS} hari.`
  }
  return null
}

const wholeInRange = (v: number, lo: number, hi: number) => isNum(v) && Number.isInteger(v) && v >= lo && v <= hi

/** Restock lead time in days: a whole number 1-60 (server: app_settings.lead_time_days). */
export function leadTimeDaysError(v: number): string | null {
  return wholeInRange(v, MIN_LEAD_TIME_DAYS, MAX_LEAD_TIME_DAYS) ? null : `Lead time harus ${MIN_LEAD_TIME_DAYS}–${MAX_LEAD_TIME_DAYS} hari.`
}

/** Days of sales a restock request covers: a whole number 1-90 (server: app_settings.cover_days). */
export function coverDaysError(v: number): string | null {
  return wholeInRange(v, MIN_COVER_DAYS, MAX_COVER_DAYS) ? null : `Hari cakupan harus ${MIN_COVER_DAYS}–${MAX_COVER_DAYS} hari.`
}

/** Safety stock in days of sales: a whole number 0-30 (server: app_settings.safety_days). */
export function safetyDaysError(v: number): string | null {
  return wholeInRange(v, MIN_SAFETY_DAYS, MAX_SAFETY_DAYS) ? null : `Stok pengaman harus ${MIN_SAFETY_DAYS}–${MAX_SAFETY_DAYS} hari.`
}

/** Goods-in quantity text: empty or 0 is "no line" (skipped, as the on-screen hint says); anything else must be a whole number above 0. */
export function wholeQtyError(text: string): string | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n) || !Number.isInteger(n)) return 'Jumlah harus bilangan bulat.'
  if (n < 0) return 'Jumlah tidak boleh negatif.'
  return null
}

/** Goods-in unit cost text: optional; zero is allowed, negative or non-numeric is not. */
export function unitCostError(text: string): string | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n)) return 'Harga beli harus berupa angka.'
  if (n < 0) return 'Harga beli tidak boleh negatif.'
  if (n > 999_999_999_999) return 'Harga beli terlalu besar.'
  return null
}

/** Ingredient default unit cost text: optional; zero is allowed, negative or non-numeric is not (server: validateDefaultUnitCost). */
export function defaultUnitCostError(text: string): string | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n)) return 'Biaya default harus berupa angka.'
  if (n < 0) return 'Biaya default tidak boleh negatif.'
  if (n > 999_999_999_999) return 'Biaya default terlalu besar.'
  return null
}
