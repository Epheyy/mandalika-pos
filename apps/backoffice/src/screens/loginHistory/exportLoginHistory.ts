import type { ListResult, LoginEvent } from '@mandalika/api'
import { appLabel, fmtLoginTime, reasonLabel, uaSummary, UNVERIFIED_TERMINAL } from './loginHistoryView'

/** The server cap on an export; the screen says so when it was hit. */
export const EXPORT_CAP = 10_000
const PAGE_LIMIT = 200

/** One export row per event, columns in the order Waktu .. IP (text cells go through the CSV escaping). */
export function toExportRows(events: readonly LoginEvent[]): Array<Record<string, string>> {
  return events.map((e) => ({
    Waktu: fmtLoginTime(e.occurredAt),
    Akun: e.userName,
    Email: e.email,
    Hasil: e.result === 'success' ? 'Berhasil' : 'Gagal',
    Alasan: reasonLabel(e.reason),
    Aplikasi: appLabel(e.app),
    Outlet: e.outletName ?? '',
    Terminal: e.terminalStatus === 'unverified' ? UNVERIFIED_TERMINAL : (e.terminalCode ?? ''),
    Perangkat: uaSummary(e.userAgent),
    IP: e.ip,
  }))
}

/**
 * Pages the filtered list at limit 200 until the last page or the cap. `capped` says rows beyond the cap exist
 * (the first `cap` rows are returned). A page that fails rejects the whole read: never a partial file.
 */
export async function loadForExport(
  list: (page: number, limit: number) => Promise<ListResult<LoginEvent>>,
  cap: number = EXPORT_CAP,
): Promise<{ rows: LoginEvent[]; capped: boolean }> {
  const rows: LoginEvent[] = []
  for (let page = 1; ; page++) {
    const res = await list(page, PAGE_LIMIT)
    rows.push(...res.data)
    const total = res.meta?.total
    const hasMore = total !== undefined ? rows.length < total : res.data.length === PAGE_LIMIT
    if (!hasMore) return { rows: rows.slice(0, cap), capped: rows.length > cap }
    if (rows.length >= cap) return { rows: rows.slice(0, cap), capped: true }
  }
}
