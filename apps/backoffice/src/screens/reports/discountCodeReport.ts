import { fetchAllPages, type components } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { wrapMoney } from '../../ui/wrapMoney'

export type CodeReport = components['schemas']['DiscountCodeReport']
export type CodeRow = CodeReport['data'][number]

export const count = (n?: number | null) => n == null ? '—' : n.toLocaleString('id-ID')
export const money = (n?: number) => n == null ? '—' : wrapMoney(BRAND.currency.format(n))

export function averageDiscount(row: CodeRow) {
  return row.redemptions && row.redemptions > 0 && row.valueGiven != null
    ? Math.round(row.valueGiven / row.redemptions) : undefined
}

/** The report uses the current, global counter, independent of the selected business days. */
export function quotaOf(row: CodeRow) {
  const { usageLimit: limit, usageCount: used, remaining } = row
  const unlimited = limit === null || limit === 0 || (limit === undefined && remaining === null)
  const ratio = limit != null && limit > 0 && used != null ? Math.max(0, Math.min(1, used / limit)) : null
  return {
    ratio,
    limit: unlimited ? 'Tanpa batas' : count(limit),
    remaining: unlimited ? 'Tanpa batas' : count(remaining),
    unlimited,
  }
}

export function filterCodes(rows: CodeRow[], query: string, status: string) {
  const term = query.trim().toLocaleLowerCase('id')
  return rows.filter(row => (!status || row.status === status) &&
    (!term || [row.code, row.promotionName].some(text => text?.toLocaleLowerCase('id').includes(term))))
}

/**
 * The API only filters by outlet and date. Read all pages only while the list is filtered.
 * Code is unique in discount_codes. Keep the server summary, as a receipt can use multiple codes.
 */
export async function allCodePages(load: (page: number, limit: number) => Promise<CodeReport>): Promise<CodeReport> {
  let summary: CodeReport['summary'] = {}
  const data = await fetchAllPages(async (page, limit) => {
    const report = await load(page, limit)
    if (page === 1) summary = report.summary
    return { meta: report.meta, data: report.data.map(row => ({ ...row, id: row.code ?? '' })) }
  })
  return { summary, data, meta: { page: 1, total: data.length, limit: data.length } }
}
