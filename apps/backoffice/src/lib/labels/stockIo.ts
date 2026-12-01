import type { StockIoDirection, StockIoReasonCode, StockIoStatus } from '@mandalika/api'
import type { LabelMap } from './types'

/** Reason labels per spec 5.2. `data_entry` and `other` are valid for both directions. */
export const STOCK_IO_REASON = {
  factory_delivery: { label: 'Kiriman pabrik/gudang', tone: 'neutral' },
  warranty: { label: 'Penggantian garansi', tone: 'neutral' },
  found: { label: 'Ditemukan', tone: 'neutral' },
  data_entry: { label: 'Salah input', tone: 'neutral' },
  other: { label: 'Lainnya', tone: 'neutral' },
  damaged: { label: 'Rusak', tone: 'neutral' },
  expired: { label: 'Kedaluwarsa', tone: 'neutral' },
  lost: { label: 'Hilang', tone: 'neutral' },
  tester_sample: { label: 'Tester / sampel / display', tone: 'neutral' },
  gift_promo: { label: 'Hadiah / promosi', tone: 'neutral' },
} as const satisfies LabelMap<StockIoReasonCode>

export const STOCK_IO_STATUS = {
  draft: { label: 'Draf', tone: 'neutral' },
  pending_approval: { label: 'Menunggu persetujuan', tone: 'warn' },
  posted: { label: 'Diposting', tone: 'ok' },
  rejected: { label: 'Ditolak', tone: 'danger' },
  cancelled: { label: 'Dibatalkan', tone: 'neutral' },
} as const satisfies LabelMap<StockIoStatus>

export const STOCK_IO_DIRECTION = {
  in: { label: 'Masuk', tone: 'ok' },
  out: { label: 'Keluar', tone: 'warn' },
} as const satisfies LabelMap<StockIoDirection>
