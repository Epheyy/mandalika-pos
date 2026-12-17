import type { CrossOutletLookupLog } from '@mandalika/api'
import { dayOf, PAGE_SIZES, pageOf, uuidOf } from '../reports/reportFilters'

export const LOOKUP_SCHEMA = {
  pengguna: { key: 'pengguna', default: '' },
  outlet: { key: 'outlet', default: '' },
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  hal: { key: 'hal', default: 1 },
  per: { key: 'per', default: 25 },
}

type LookupState = { [K in keyof typeof LOOKUP_SCHEMA]: (typeof LOOKUP_SCHEMA)[K]['default'] }

export function lookupFilters(state: LookupState) {
  const userId = uuidOf(state.pengguna).toLowerCase()
  const outletId = uuidOf(state.outlet).toLowerCase()
  // This endpoint interprets bare dates as inclusive calendar days in Asia/Jakarta.
  const from = dayOf(state.dari, '')
  const to = dayOf(state.sampai, '')
  const params: Record<string, string> = {}
  if (userId) params.userId = userId
  if (outletId) params.outletId = outletId
  if (from) params.from = from
  if (to) params.to = to
  return {
    userId, outletId, from, to, params,
    reversed: !!from && !!to && from > to,
    page: pageOf(state.hal),
    pageSize: PAGE_SIZES.includes(state.per) ? state.per : LOOKUP_SCHEMA.per.default,
  }
}

const clock = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function fmtLookupTime(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso || '—'
  const p = Object.fromEntries(clock.formatToParts(date).map(part => [part.type, part.value]))
  return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute}:${p.second} WIB`
}

export const KIND_LABEL = { order_number: 'No. order', phone: 'No. HP' } as const

/** Enforce the four-digit limit in both views, even with an older unmasked response. */
export function lookupValue(entry: Pick<CrossOutletLookupLog, 'queryKind' | 'queryValue'>): string {
  if (entry.queryKind === 'order_number') return entry.queryValue || '—'
  if (entry.queryKind !== 'phone') return '—'
  const suffix = entry.queryValue.replace(/\D/g, '').slice(-4)
  return suffix ? `****${suffix}` : '—'
}

/** A blocked lookup never ran. Only a completed request can have a zero result count. */
export function lookupCount(entry: Pick<CrossOutletLookupLog, 'rateLimited' | 'resultCount'>) {
  return entry.rateLimited ? '—' : String(entry.resultCount)
}
