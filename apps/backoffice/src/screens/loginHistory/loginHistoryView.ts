import type { LoginEvent } from '@mandalika/api'
import { dayInZone, shiftDay } from '../../lib/businessDay'
import { dayOf } from '../reports/reportFilters'

const REASON_LABEL: Record<string, string> = {
  wrong_password: 'Password salah',
  unknown_email: 'Email tidak terdaftar',
  rate_limited: 'Terlalu banyak percobaan',
  account_locked: 'Akun dikunci sementara',
  password_changed: 'Password baru saja diubah',
  server_error: 'Gangguan server',
}

const APP_LABEL: Record<string, string> = { backoffice: 'Backoffice', pos: 'POS', other: 'Lainnya' }

/** The failure reason in words; an unknown code is shown as it is, no reason is empty. */
export function reasonLabel(code: string | null | undefined): string {
  if (!code) return ''
  return REASON_LABEL[code] ?? code
}

export function appLabel(code: string): string {
  return APP_LABEL[code] ?? code
}

export const UNVERIFIED_TERMINAL = 'tidak terverifikasi'

/** "BSD / BSD-02" when the server verified the tablet, "tidak terverifikasi" when it could not, else a dash. */
export function terminalLabel(ev: Pick<LoginEvent, 'terminalStatus' | 'outletName' | 'terminalCode'>): string {
  if (ev.terminalStatus === 'unverified') return UNVERIFIED_TERMINAL
  if (ev.terminalStatus === 'verified') return [ev.outletName, ev.terminalCode].filter(Boolean).join(' / ') || '-'
  return '-'
}

/** "2.29.0 · APK 14" for a POS sign-in (the bundle version, then the APK's code); a dash for apps that report none. */
export function appVersionLabel(ev: Pick<LoginEvent, 'app' | 'appVersion' | 'nativeVersionCode'>): string {
  if (ev.app !== 'pos') return '—'
  const bundle = ev.appVersion === 'builtin' ? 'Bawaan APK' : ev.appVersion
  const parts = [bundle, ev.nativeVersionCode != null ? `APK ${ev.nativeVersionCode}` : null].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'Tidak diketahui'
}

const ANDROID_MODEL = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\s*[;)]/

function browserOf(ua: string): string {
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge'
  if (/OPR\//.test(ua)) return 'Opera'
  if (/Firefox\//.test(ua)) return 'Firefox'
  if (/(Chrome|CriOS)\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return ''
}

function osOf(ua: string): string {
  if (/Windows/.test(ua)) return 'Windows'
  if (/Android/.test(ua)) return 'Android'
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS'
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS'
  if (/Linux|X11/.test(ua)) return 'Linux'
  return ''
}

/** A short device summary from the User-Agent: the Android model, else "browser · OS". */
export function uaSummary(ua: string): string {
  if (ua.trim() === '') return '-'
  const model = /Android/.test(ua) ? ANDROID_MODEL.exec(ua)?.[1]?.trim() : undefined
  if (model && model.length <= 40) return `Android · ${model}`
  const browser = browserOf(ua)
  const os = osOf(ua)
  if (browser && os) return `${browser} · ${os}`
  return browser || os || 'Lainnya'
}

const WIB_PARTS = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

/** "02 Des 14:05:11 WIB", whatever the browser's own zone is. */
export function fmtLoginTime(iso: string, separator = ' '): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = Object.fromEntries(WIB_PARTS.formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.day} ${p.month}${separator}${p.hour}:${p.minute}:${p.second} WIB`
}

export const DEFAULT_RETENTION_DAYS = 180

/** The note under the table; an older server that does not send the setting reads as the default. */
export function retentionNote(days: number | undefined): string {
  return `Riwayat disimpan ${days ?? DEFAULT_RETENTION_DAYS} hari.`
}

export const PERIODS = ['hari-ini', '7-hari', '30-hari', 'sendiri'] as const
export type Period = (typeof PERIODS)[number]
export const DEFAULT_PERIOD: Period = '7-hari'

export const PERIOD_OPTIONS: ReadonlyArray<{ value: Period; label: string }> = [
  { value: 'hari-ini', label: 'Hari ini' },
  { value: '7-hari', label: '7 hari terakhir' },
  { value: '30-hari', label: '30 hari terakhir' },
  { value: 'sendiri', label: 'Pilih sendiri' },
]

/** The from/to days (YYYY-MM-DD, Jakarta) of a period; junk or an unknown period is the default 7 days. */
export function periodRange(period: string, dari: string, sampai: string, now: Date = new Date()): { from: string; to: string } {
  const today = dayInZone(now.toISOString(), 'Asia/Jakarta')
  const lastWeek = { from: shiftDay(today, -6), to: today }
  switch (period) {
    case 'hari-ini': return { from: today, to: today }
    case '30-hari': return { from: shiftDay(today, -29), to: today }
    case 'sendiri': return { from: dayOf(dari, lastWeek.from), to: dayOf(sampai, lastWeek.to) }
    default: return lastWeek
  }
}

interface ActiveFilterParts {
  period: string
  from: string
  to: string
  outletName?: string
  resultLabel?: string
  appLabel?: string
  search?: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/** "1–7 Des 2026", or "28 Nov – 3 Des 2026" across months and "31 Des 2025 – 2 Jan 2026" across years. Input YYYY-MM-DD. */
export function rangeLabel(from: string, to: string): string {
  const [fy, fm, fd] = from.split('-').map(Number)
  const [ty, tm, td] = to.split('-').map(Number)
  if (!fy || !fm || !fd || !ty || !tm || !td) return `${from} sampai ${to}`
  const mon = (m: number) => MONTHS[m - 1]
  if (from === to) return `${td} ${mon(tm)} ${ty}`
  if (fy === ty && fm === tm) return `${fd}–${td} ${mon(tm)} ${ty}`
  if (fy === ty) return `${fd} ${mon(fm)} – ${td} ${mon(tm)} ${ty}`
  return `${fd} ${mon(fm)} ${fy} – ${td} ${mon(tm)} ${ty}`
}

/** "Filter aktif: Outlet BSD · Gagal · 30 hari terakhir", or '' when nothing differs from the default. */
export function activeFilterLine(p: ActiveFilterParts): string {
  const parts = [
    p.outletName && `Outlet ${p.outletName}`,
    p.resultLabel,
    p.appLabel && `Aplikasi ${p.appLabel}`,
    p.search && `cari "${p.search}"`,
    p.period !== DEFAULT_PERIOD && (p.period === 'sendiri' ? rangeLabel(p.from, p.to) : PERIOD_OPTIONS.find((o) => o.value === p.period)?.label),
  ].filter(Boolean) as string[]
  return parts.length ? `Filter aktif: ${parts.join(' · ')}` : ''
}

export const MAX_LOGIN_SEARCH = 100

/** Validate before requesting either the list or an export. The server counts Unicode code points. */
export function loginFilterError(from: string, to: string, search: string, outsideScope: boolean): string | null {
  if (outsideScope) return 'Outlet di luar cakupan Anda. Atur ulang filter untuk melihat riwayat yang tersedia.'
  if (from > to) return 'Tanggal akhir harus sama dengan atau setelah tanggal awal.'
  if (Array.from(search).length > MAX_LOGIN_SEARCH) return `Gunakan maksimal ${MAX_LOGIN_SEARCH} karakter untuk pencarian.`
  return null
}
