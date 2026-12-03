import type { StoreReturn, StoreReturnReasonCode } from '@mandalika/api'
import type { LabelMap } from './types'

export const STORE_RETURN_STATUS = {
  draft: { label: 'Draf', tone: 'neutral' },
  submitted: { label: 'Diajukan', tone: 'warn' },
  approved: { label: 'Disetujui', tone: 'info' },
  sent: { label: 'Dikirim', tone: 'info' },
  checked_in: { label: 'Diterima gudang', tone: 'ok' },
  rejected: { label: 'Ditolak', tone: 'danger' },
  cancelled: { label: 'Dibatalkan', tone: 'neutral' },
} as const satisfies LabelMap<StoreReturn['status']>

/** The nine reasons, in the order the select shows them (spec 5.5). "other" needs a line note. */
export const STORE_RETURN_REASONS: readonly { code: StoreReturnReasonCode; label: string }[] = [
  { code: 'damaged', label: 'Barang rusak' },
  { code: 'wrong_item', label: 'Salah kirim' },
  { code: 'wrong_variant', label: 'Salah varian' },
  { code: 'overstock', label: 'Overstock' },
  { code: 'not_as_ordered', label: 'Barang tidak sesuai' },
  { code: 'unsellable', label: 'Produk tidak layak jual' },
  { code: 'defective', label: 'Produk cacat' },
  { code: 'near_expiry', label: 'Mendekati kedaluwarsa' },
  { code: 'other', label: 'Alasan lainnya' },
]

export const storeReturnReasonLabel = (code: string | undefined): string =>
  STORE_RETURN_REASONS.find((r) => r.code === code)?.label ?? 'Alasan lainnya'
