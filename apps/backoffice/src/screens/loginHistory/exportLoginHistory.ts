import type { ListResult, LoginEvent } from '@mandalika/api'
import { dayInZone } from '../../lib/businessDay'
import { appLabel, appVersionLabel, reasonLabel, uaSummary, UNVERIFIED_TERMINAL } from './loginHistoryView'

/** The server cap on an export; the screen says so when it was hit. */
export const EXPORT_CAP = 10_000
const PAGE_LIMIT = 200

const WIB_STAMP = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

/** "2026-12-02 14:05:11" in Jakarta: year first so it sorts as text and stays unambiguous across New Year. */
export function exportTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = Object.fromEntries(WIB_STAMP.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/**
 * The filters for an export: when the range reaches today, `to` is pinned to the instant of the click (RFC 3339)
 * so rows arriving while the pages load cannot shift the offset paging. A range ending on a past day is unchanged.
 */
export function exportFilters(
  filters: Record<string, string | number>,
  now: Date = new Date(),
): Record<string, string | number> {
  const to = String(filters.to ?? '')
  if (to < dayInZone(now.toISOString(), 'Asia/Jakarta')) return filters
  return { ...filters, to: now.toISOString() }
}

/** One export row per event, columns in the order Waktu .. IP (text cells go through the CSV escaping). */
export function toExportRows(events: readonly LoginEvent[]): Array<Record<string, string>> {
  return events.map((e) => ({
    'Waktu (WIB)': exportTime(e.occurredAt),
    Akun: e.userName,
    Email: e.email,
    Hasil: e.result === 'success' ? 'Berhasil' : 'Gagal',
    Alasan: reasonLabel(e.reason),
    Aplikasi: appLabel(e.app),
    Outlet: e.outletName ?? '',
    Terminal: e.terminalStatus === 'unverified' ? UNVERIFIED_TERMINAL : (e.terminalCode ?? ''),
    Perangkat: uaSummary(e.userAgent),
    'Versi aplikasi': appVersionLabel(e),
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
  const ids = new Set<string>()
  let total: number | undefined
  for (let page = 1; ; page++) {
    const res = await list(page, PAGE_LIMIT)
    if (page === 1) total = res.meta?.total
    if (res.meta?.total !== total || (res.meta && (
      res.meta.page !== page || res.meta.limit !== PAGE_LIMIT ||
      res.data.length !== Math.min(PAGE_LIMIT, res.meta.total - rows.length)
    ))) {
      throw new Error('Riwayat berubah atau tidak lengkap. Muat ulang sebelum mengunduh.')
    }
    for (const event of res.data) {
      if (!event.id || ids.has(event.id)) throw new Error('Data login tidak konsisten. Muat ulang sebelum mengunduh.')
      ids.add(event.id)
      rows.push(event)
    }
    const hasMore = total !== undefined ? rows.length < total : res.data.length === PAGE_LIMIT
    if (!hasMore) return { rows: rows.slice(0, cap), capped: rows.length > cap }
    if (rows.length >= cap) return { rows: rows.slice(0, cap), capped: true }
  }
}
