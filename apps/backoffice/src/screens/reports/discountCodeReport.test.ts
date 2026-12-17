import { describe, expect, it } from 'vitest'
import { allCodePages, averageDiscount, filterCodes, quotaOf } from './discountCodeReport'

describe('discount code report', () => {
  it('distinguishes unlimited, exhausted, over-limit and missing quota', () => {
    for (const usageLimit of [null, 0]) {
      expect(quotaOf({ usageLimit, usageCount: 94, remaining: null })).toMatchObject({ remaining: 'Tanpa batas', ratio: null })
    }
    expect(quotaOf({ usageLimit: 10, usageCount: 10, remaining: 0 })).toMatchObject({ ratio: 1, remaining: '0' })
    expect(quotaOf({ usageLimit: 10, usageCount: 11, remaining: -1 })).toMatchObject({ ratio: 1, remaining: '-1' })
    expect(quotaOf({}).remaining).toBe('—')
  })
  it('averages the period discount using that code’s transactions only', () => {
    expect(averageDiscount({ valueGiven: 10000, usageCount: 80, redemptions: 3 })).toBe(3333)
    expect(averageDiscount({ redemptions: 0 })).toBeUndefined()
  })
  it('searches beyond the first 200 rows and keeps the distinct receipt count from the server', async () => {
    const summary = { distinctCodes: 201, totalRedemptions: 333, totalValue: 402000 }
    const report = await allCodePages(async (page, limit) => ({
      data: Array.from({ length: page === 1 ? 200 : 1 }, (_, i) => ({
        code: `KODE-${page}-${i}`, promotionName: page === 2 ? 'Promo Akhir Tahun' : null,
        status: 'aktif', redemptions: 2, valueGiven: 2000,
      })),
      meta: { page, limit, total: 201 }, summary,
    }))
    expect(report.summary).toEqual(summary)
    expect(filterCodes(report.data, ' akhir ', 'aktif').map(row => row.code)).toEqual(['KODE-2-0'])
    expect(filterCodes(report.data, 'kode-2-0', 'nonaktif')).toHaveLength(0)
  })
  it('refuses a partial result if the last page fails', async () => {
    await expect(allCodePages(async (page, limit) => {
      if (page > 1) throw new Error('gagal')
      return { data: Array.from({ length: limit }, (_, i) => ({ code: String(i) })), meta: { page, limit, total: 202 }, summary: {} }
    })).rejects.toThrow('gagal')
  })
})
