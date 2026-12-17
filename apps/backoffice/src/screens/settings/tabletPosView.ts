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

export const DEVICE_FILTERS = [
  { id: 'all', label: 'Semua' },
  { id: 'needs_apk', label: 'Perlu APK baru' },
  { id: 'behind', label: 'Tertinggal' },
  { id: 'unreported', label: 'Belum dilaporkan' },
  { id: 'up_to_date', label: 'Terbaru' },
  { id: 'inactive', label: 'Tidak aktif' },
] as const

export type DeviceFilter = (typeof DEVICE_FILTERS)[number]['id']

/** The same mutually exclusive buckets drive counts and rows. Do not sort the server's priority order. */
export function groupDevices(devices: PosDevice[]) {
  const groups: Record<DeviceFilter, PosDevice[]> = {
    all: devices, needs_apk: [], behind: [], unreported: [], up_to_date: [], inactive: [],
  }
  for (const d of devices) groups[d.active ? d.status : 'inactive'].push(d)
  return groups
}

export function deviceExplanation(d: PosDevice): string {
  if (!d.active) return 'Tidak ada kontak dalam 7 hari terakhir. Tablet ini tidak masuk hitungan tablet aktif.'
  switch (d.status) {
    case 'needs_apk':
      return 'Rilis aplikasi yang lebih baru memerlukan APK baru. Periksa pemasangan APK pada tablet ini.'
    case 'behind':
      return 'Pembaruan aplikasi tersedia untuk APK yang terpasang. Periksa pembaruan di tablet ini.'
    case 'unreported':
      return d.appVersion != null || d.nativeVersionCode != null
        ? 'Versi yang tersimpan berasal dari laporan sebelumnya. Versi saat ini belum dapat dipastikan.'
        : 'Tablet belum melaporkan versi aplikasi dan APK secara lengkap.'
    case 'up_to_date':
      return 'Tidak ada pembaruan aplikasi yang tersedia untuk tablet ini.'
  }
}
