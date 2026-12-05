import type { PosDevice, PosDeviceSummary } from '@mandalika/api'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** The status column. An inactive tablet reads "Tidak aktif" whatever its version status. */
export function statusLabel(d: PosDevice): string {
  if (!d.active) return 'Tidak aktif'
  switch (d.status) {
    case 'up_to_date':
      return 'Terbaru'
    case 'behind':
      return d.latestVersion ? `Tertinggal (terbaru ${d.latestVersion})` : 'Tertinggal'
    case 'needs_apk':
      return 'Perlu APK baru'
    case 'unreported':
      return 'Belum dilaporkan'
  }
}

export function appVersionText(v: string | null | undefined): string {
  if (!v) return '—'
  return v === 'builtin' ? 'Bawaan APK' : v
}

/** Lines above the table: one per latest release, then the up-to-date count (merged into the line when there is one release). */
export function summaryLines(s: PosDeviceSummary): string[] {
  const count = `${s.upToDateCount} dari ${s.activeCount} tablet aktif sudah terbaru`
  const releases = s.releases.map((r) => `Versi terbaru (APK ${r.nativeVersionCode}): ${r.version}`)
  if (releases.length === 1) return [`${releases[0]} · ${count}`]
  return [...releases, count]
}

export function agoText(iso: string | null | undefined, now: Date): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const diff = Math.max(0, now.getTime() - t)
  if (diff < MINUTE_MS) return 'baru saja'
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)} menit lalu`
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)} jam lalu`
  return `${Math.floor(diff / DAY_MS)} hari lalu`
}
