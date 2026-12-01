import type { GoLiveCheck } from '@mandalika/api'

/** The outlet go-live checklist (spec section 7), one line per step. Mirrors docs/runbooks/outlet-go-live.md. */
export const GO_LIVE_CHECKLIST: readonly string[] = [
  'POS: outlet tidak punya penjualan uji atau pergerakan stok yang tidak boleh sampai ke ERP. Bila ada, bersihkan sebelum langkah 3.',
  'Admin ERP: nol-kan stok barang jadi outlet (impor QTY 0) dan hubungkan outlet ke klien POS ("Outlet stok").',
  'Staf outlet: hitung rak, buat Stok Opname jenis Go-live, ajukan; supervisor menyetujui.',
  'Cek outbox ERP outlet (semua terkirim), lalu bandingkan stok ERP per produk dengan stok POS.',
  'Mulai berjualan.',
]

/**
 * What the outlet already holds before its go-live count. Advisory only: null when there is nothing to warn about.
 * The last sentence is always present when any earlier one is.
 */
export function goLiveWarning(c: GoLiveCheck): string | null {
  if (c.movementCount === 0 && c.undeliveredErpCount === 0 && !c.goLiveCountId) return null
  const parts: string[] = []
  if (c.goLiveCountId) parts.push('Outlet ini sudah punya opname go-live.')
  if (c.movementCount > 0) parts.push(`Outlet ini sudah punya ${c.movementsCapped ? '1000+' : c.movementCount} pergerakan stok.`)
  if (c.undeliveredErpCount > 0) parts.push(`${c.undeliveredErpCount} dokumen ERP belum terkirim.`)
  parts.push('Semua itu akan terkirim ke ERP begitu ERP mengambil alih outlet ini. Cek daftar go-live sebelum lanjut.')
  return parts.join(' ')
}

/** A loaded go-live check and the outlet it was read for. */
export interface LoadedGoLive {
  outletId: string
  check: GoLiveCheck
}

/** The warning for the outlet chosen now; a check loaded for another outlet (still in flight after a switch) shows nothing. */
export function goLiveWarningFor(loaded: LoadedGoLive | null, outletId: string | null): string | null {
  if (!loaded || loaded.outletId !== outletId) return null
  return goLiveWarning(loaded.check)
}

/** Go-live is an outlet-only type: a combined-view location that is not an outlet ("o:<id>") falls back to "regular". */
export function typeForLocation<T extends string>(type: T, allowCombined: boolean, locationKey: string): T | 'regular' {
  return allowCombined && !locationKey.startsWith('o:') ? 'regular' : type
}
