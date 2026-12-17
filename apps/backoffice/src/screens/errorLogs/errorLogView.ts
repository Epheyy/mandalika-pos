import type { ErrorLog } from '@mandalika/api'
import { dayStartIso } from '../../lib/businessDay'
import { ERROR_SOURCE } from '../../lib/labels/errorSource'
import { dayOf, enumOf, pageOf, PAGE_SIZES, uuidOf } from '../reports/reportFilters'

export const LOG_SCHEMA = {
  sumber: { key: 'sumber', default: '' },
  outlet: { key: 'outlet', default: '' },
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: 25 },
}

type LogState = { [K in keyof typeof LOG_SCHEMA]: (typeof LOG_SCHEMA)[K]['default'] }

export function errorLogFilters(state: LogState) {
  const source = enumOf(state.sumber, Object.keys(ERROR_SOURCE), '')
  const outletId = uuidOf(state.outlet)
  const start = dayOf(state.dari, '')
  const end = dayOf(state.sampai, '')
  const reversed = !!start && !!end && start > end
  const params: Record<string, string> = {}
  if (source) params.source = source
  if (outletId) params.outletId = outletId
  if (start) params.from = dayStartIso(start)
  // ErrorLogs compares created_at <= to, including PostgreSQL's last microsecond of the WIB day.
  if (end) params.to = `${end}T23:59:59.999999+07:00`
  return {
    source, outletId, start, end, reversed, params,
    page: pageOf(state.hal),
    pageSize: PAGE_SIZES.includes(state.per) ? state.per : LOG_SCHEMA.per.default,
  }
}

const clock = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function logTime(iso?: string | null) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso
  const p = Object.fromEntries(clock.formatToParts(date).map(part => [part.type, part.value]))
  return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute}:${p.second}`
}

export function exportLogRow(e: ErrorLog) {
  return {
    Sumber: e.source,
    Jenis: e.kind ?? '',
    Pesan: e.message,
    Aksi: e.action ?? '',
    Outlet: e.outletName ?? e.outletId ?? '',
    Pengguna: e.userName ?? e.userId ?? '',
    Perangkat: e.deviceId ?? '',
    Versi: e.appVersion ?? '',
    Waktu: logTime(e.createdAt),
  }
}
