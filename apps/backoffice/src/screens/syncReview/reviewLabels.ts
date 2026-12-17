import type { SyncReviewItem } from '@mandalika/api'
import { SYNC_REVIEW_REASON } from '../../lib/labels/review'
import { methodLabel } from '../../lib/splitPayment'
import { voidModeLabel, voidReasonLabel } from '../../lib/labels/void'

const REASONS: Record<string, string> = Object.fromEntries(
  Object.entries(SYNC_REVIEW_REASON).map(([k, v]) => [k, v.label]),
)

/** Reason filter options; 'none' = parked by old attempt counting (server filter value). */
export const REASON_FILTERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '', label: 'Semua alasan' },
  { id: 'forbidden', label: REASONS.forbidden },
  { id: 'actor_mismatch', label: REASONS.actor_mismatch },
  { id: 'offline_expired', label: REASONS.offline_expired },
  { id: 'competing_receipt', label: REASONS.competing_receipt },
  { id: 'rejected', label: 'Ditolak server (rejected)' },
  { id: 'conflict', label: 'Ditolak server (conflict)' },
  { id: 'batch_rejected', label: REASONS.batch_rejected },
  { id: 'sale_in_review', label: REASONS.sale_in_review },
  { id: 'none', label: 'Gagal berulang (versi lama)' },
]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An outlet id from the URL; anything else (a stale or pasted link) means "all outlets", not a 400 from the server. */
export function outletOf(value: string): string {
  return UUID.test(value) ? value : ''
}

/** A reason filter from the URL; a value that is not one of the options means "all reasons". */
export function reasonFilterOf(value: string): string {
  return REASON_FILTERS.some((r) => r.id === value) ? value : ''
}

export function reasonLabel(code: string | null | undefined): string {
  if (!code) return 'Gagal berulang (versi lama)'
  return REASONS[code] ?? `Ditolak (${code})`
}

/** The server's refund review texts (backend/internal/service/refund_input.go) all end with the
 *  same "jangan bayar ulang" warning and ride in reviewReason/lastError, not in reviewCode (that
 *  is the generic conflict/rejected). Matched by their stable lead phrase, longest-specific first. */
const REFUND_DO_NOT_PAY_AGAIN = 'Jika uang sudah dikembalikan, jangan bayar ulang.'
const REFUND_REASONS: ReadonlyArray<{ match: string; label: string }> = [
  { match: 'melebihi sisa barang', label: 'Refund melebihi sisa barang yang belum direfund (bisa jadi refund ganda)' },
  { match: 'Sebagian transaksi ini sudah direfund dari tablet lain', label: 'Tablet versi lama me-refund transaksi yang sebagian sudah direfund; perbarui aplikasi lalu refund sisa barang' },
  { match: 'promo paket/beli-gratis', label: 'Barang promo paket/beli-gratis harus direfund bersamaan seluruhnya' },
  { match: 'Transaksi lama hanya bisa direfund seluruhnya', label: 'Transaksi lama hanya bisa direfund seluruhnya' },
  { match: 'tidak dikenal, ganda', label: 'Baris barang refund tidak dikenal, ganda, atau jumlahnya tidak valid' },
  { match: 'Kode alasan refund tidak valid', label: 'Kode alasan refund tidak valid' },
]

/** Short readable label for a refund review text, with the do-not-pay-again note kept whenever the
 *  server text carried it. null = not a known refund text (show the raw text instead). */
export function refundReviewLabel(text: string | null | undefined): string | null {
  if (!text) return null
  const hit = REFUND_REASONS.find((r) => text.includes(r.match))
  if (!hit) return null
  return text.includes(REFUND_DO_NOT_PAY_AGAIN) ? `${hit.label}. ${REFUND_DO_NOT_PAY_AGAIN}` : hit.label
}

const AMOUNT_FLAGS: Record<string, string> = {
  amount_mismatch: 'Jumlah refund dari tablet berbeda dengan hitungan server (informasi; tercatat sesuai hitungan server)',
  over_total: 'Jumlah refund dari tablet melebihi sisa transaksi (informasi; tercatat maksimal sisa transaksi)',
}

export function amountFlagLabel(flag: string | null | undefined): string | null {
  return flag ? (AMOUNT_FLAGS[flag] ?? null) : null
}

const TYPES: Record<string, string> = {
  order: 'Penjualan',
  refund: 'Refund',
  void: 'Pembatalan',
  shift_open: 'Buka shift',
  shift_close: 'Tutup shift',
  cash_flow: 'Kas masuk/keluar',
  customer_create: 'Pelanggan baru',
  transfer_receive: 'Terima transfer',
}

export function typeLabel(t: string): string {
  return TYPES[t] ?? t
}

export const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000

export function isStale(lastReportedAt: string, now: number = Date.now()): boolean {
  return now - Date.parse(lastReportedAt) > STALE_AFTER_MS
}

export { fmtWib } from '../../lib/fmtWib'

const idr = (n: unknown) =>
  typeof n === 'number' ? n.toLocaleString('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }) : '—'
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : '—')

function itemsLine(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0) return '—'
  return v
    .map((it) => {
      const o = (it ?? {}) as Record<string, unknown>
      const name = str(o.productName ?? o.name ?? o.productId)
      const size = typeof o.variantSize === 'string' ? ` ${o.variantSize}` : ''
      const qty = o.quantity ?? o.qty ?? o.receivedQty
      return `${name}${size} × ${typeof qty === 'number' ? qty : '?'}`
    })
    .join(', ')
}

/** "QRIS Rp 751.000 + Tunai Rp 500.000" for the payment lines of a queued sale; '' without lines. */
export function tendersLine(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0) return ''
  return v
    .map((t) => {
      const o = (t ?? {}) as Record<string, unknown>
      return `${methodLabel(typeof o.method === 'string' ? o.method : '?')} ${idr(o.amount)}`
    })
    .join(' + ')
}

function refundItemsLine(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0) return 'Semua barang (refund seluruhnya)'
  return v
    .map((it) => {
      const o = (it ?? {}) as Record<string, unknown>
      const line = typeof o.lineNo === 'number' ? `Baris ${o.lineNo}` : str(o.productName ?? o.name)
      const name = typeof o.lineNo === 'number' && typeof (o.productName ?? o.name) === 'string' ? ` (${String(o.productName ?? o.name)})` : ''
      return `${line}${name} × ${typeof o.quantity === 'number' ? o.quantity : '?'}`
    })
    .join(', ')
}

/** The replacement sale riding with a parked void: its payment lines as applied, else the sale payload's own. */
function voidReplacementLine(p: Record<string, unknown>): string | null {
  if (p.mode !== 'replace') return null
  const r = (p.replacement ?? {}) as Record<string, unknown>
  const tenders = tendersLine(p.replacementTenders) || tendersLine(r.tenders)
  const items = Array.isArray(r.items) && r.items.length > 0 ? `${r.items.length} baris barang` : ''
  const parts = [items, tenders].filter(Boolean)
  return `Ya, pengganti ikut terkirim${parts.length ? ` (${parts.join('; ')})` : ''}`
}

/** Human summary of a review item's payload, per type. Unknown types → []. */
export function payloadSummary(type: string, p: Record<string, unknown>): Array<[string, string]> {
  switch (type) {
    case 'refund':
      return [
        ['Struk', str(p.orderNumber)],
        ['Barang', refundItemsLine(p.items)],
        [p.refundAmount != null ? 'Jumlah diklaim tablet' : 'Jumlah', idr(p.refundAmount ?? p.total)],
        ['Metode', typeof p.paymentMethod === 'string' && p.paymentMethod.trim() ? methodLabel(p.paymentMethod) : '—'],
        ...(typeof p.payoutMethod === 'string' && p.payoutMethod.trim() ? [['Dikembalikan lewat', methodLabel(p.payoutMethod)] as [string, string]] : []),
        ['Alasan', str(p.reason)],
      ]
    case 'void': {
      const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : null
      const replacement = voidReplacementLine(p)
      return [
        ['Struk dibatalkan', str(p.orderNumber)],
        ['Mode', voidModeLabel(typeof p.mode === 'string' ? p.mode : 'none')],
        ['Alasan', typeof p.reasonCode === 'string' ? voidReasonLabel(p.reasonCode) : '—'],
        ...(note ? [['Catatan', note] as [string, string]] : []),
        ...(typeof p.total === 'number' ? [['Total struk asli', idr(p.total)] as [string, string]] : []),
        ...(replacement ? [['Pengganti', replacement] as [string, string]] : []),
      ]
    }
    case 'order':
      return [
        ['Struk', str(p.orderNumber)],
        ['Barang', itemsLine(p.items)],
        ['Metode', typeof p.paymentMethod === 'string' && p.paymentMethod.trim() ? methodLabel(p.paymentMethod) : '—'],
        ...(tendersLine(p.tenders) ? [['Pembayaran', tendersLine(p.tenders)] as [string, string]] : []),
        ['Dibayar', idr(p.amountPaid)],
      ]
    case 'shift_open':
      return [['Kas awal', idr(p.startingCash)]]
    case 'shift_close':
      return [['Kas akhir', idr(p.closingCash)]]
    case 'cash_flow':
      return [['Jenis', str(p.type)], ['Jumlah', idr(p.amount)], ['Keterangan', str(p.description)]]
    case 'customer_create':
      return [['Nama', str(p.name)], ['Telepon', str(p.phone)]]
    case 'transfer_receive':
      return [['Transfer', str(p.transferId)], ['Barang', itemsLine(p.items)], ['Selisih', str(p.discrepancyReason)]]
    default:
      return []
  }
}

/** True when a page past the first came back empty (its last row was resolved, possibly by
 *  another user): step back instead of showing an empty state next to a non-zero open count. */
export function shouldStepBack(s: { loading: boolean; error: string | null; rowCount: number; page: number }): boolean {
  return !s.loading && !s.error && s.rowCount === 0 && s.page > 1
}

/**
 * How an opened item compares with the answer the list has now. A heartbeat can move the times without invalidating a
 * note; a different reason, payload or resolution needs a fresh review (`changed`). An item the list does not have is
 * `unknown`: it may have moved to another page, or the list is still loading. It is not known to be resolved.
 */
export function reviewFreshness(item: SyncReviewItem, current: SyncReviewItem | undefined): 'same' | 'changed' | 'unknown' {
  if (!current) return 'unknown'
  const same = item.outletId === current.outletId && item.capturedOutletId === current.capturedOutletId && item.type === current.type &&
    item.reviewCode === current.reviewCode && item.reviewReason === current.reviewReason && item.appliedOnServer === current.appliedOnServer &&
    item.ownerUserId === current.ownerUserId && item.resolvedAt === current.resolvedAt && JSON.stringify(item.payload) === JSON.stringify(current.payload)
  return same ? 'same' : 'changed'
}
