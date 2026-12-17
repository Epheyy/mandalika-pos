import { describe, expect, it } from 'vitest'
import type { PeakHoursReport } from '@mandalika/api'
import { buildPeakGrid, busiest, grandTotal, hubDayFallbacks, peakClockRange, peakCellMoney, peakDateEdit, peakFilterSummary, peakPresetOf, peakRangeError, peakPresetRange, shadeStep, perDayRows, perHourRows, slotLabel, toPeakExportRows, WEEKDAYS } from './peakHours'

const cell = (weekday: number, hourSlot: number, transactions: number, netSales: number) => ({ weekday, hourSlot, transactions, netSales })

// Task 1 cells plus one Minggu cell; weekdayDays [5,4,4,4,4,4,5] so a [wd] vs [wd-1] slip shows.
const fixture: PeakHoursReport = {
  cells: [cell(1, 9, 1, 50000), cell(1, 10, 1, 100000), cell(2, 19, 1, 140000), cell(3, 14, 1, 40000), cell(5, 24, 1, 30000), cell(7, 20, 3, 90000)],
  weekdayDays: [5, 4, 4, 4, 4, 4, 5],
  transactions: 8,
  netSales: 450000,
}
const empty: PeakHoursReport = { cells: [], weekdayDays: [5, 4, 4, 4, 4, 4, 5], transactions: 0, netSales: 0 }

const cellAt = (r: PeakHoursReport, m: 'transactions' | 'netSales' | 'avgBasket', v: 'perDay' | 'total', wd: number, slot: number) => {
  const g = buildPeakGrid(r, m, v)
  return g.rows[wd - 1].cells[g.slots.indexOf(slot)]
}

describe('peakPresetRange', () => {
  it('computes each preset from the Jakarta today', () => {
    expect(peakPresetRange('4-minggu', '2026-12-03')).toEqual({ from: '2026-11-06', to: '2026-12-03' })
    expect(peakPresetRange('7-hari', '2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' })
    expect(peakPresetRange('bulan-ini', '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-03' })
    expect(peakPresetRange('bulan-lalu', '2026-12-03')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(peakPresetRange('bulan-lalu', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(peakPresetRange('bulan-lalu', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })
})

describe('buildPeakGrid', () => {
  it('spans a continuous slot range and leaves empty cells null (total view)', () => {
    const g = buildPeakGrid(fixture, 'transactions', 'total')
    expect(g.slots).toEqual(Array.from({ length: 16 }, (_, i) => i + 9))
    expect(g.rows.map((r) => r.label)).toEqual([...WEEKDAYS])
    const senin = g.rows[0].cells
    expect(senin[0]).toBe(1)
    expect(senin[1]).toBe(1)
    expect(senin.filter((c) => c === null)).toHaveLength(14)
    expect(g.rows[0].total).toBe(2)
    expect(g.colTotals[g.slots.indexOf(20)]).toBe(3)
    expect(g.max).toBe(3)
  })

  it("divides weekday cells by that weekday's day count in perDay", () => {
    expect(cellAt(fixture, 'transactions', 'perDay', 1, 10)).toBeCloseTo(0.2)
    expect(cellAt(fixture, 'transactions', 'perDay', 7, 20)).toBeCloseTo(0.6)
    expect(cellAt(fixture, 'netSales', 'perDay', 2, 19)).toBeCloseTo(35000)
    expect(cellAt(fixture, 'netSales', 'total', 2, 19)).toBe(140000)
  })

  it('divides column totals by the period day count and row totals by the weekday count in perDay', () => {
    const g = buildPeakGrid(fixture, 'netSales', 'perDay')
    expect(g.colTotals[g.slots.indexOf(19)]).toBeCloseTo(140000 / 30)
    expect(g.rows[0].total).toBeCloseTo(150000 / 5)
  })

  it('uses net / transactions for the average basket in both views', () => {
    expect(cellAt(fixture, 'avgBasket', 'perDay', 2, 19)).toBe(140000)
    expect(cellAt(fixture, 'avgBasket', 'total', 2, 19)).toBe(140000)
    expect(cellAt(fixture, 'avgBasket', 'total', 7, 20)).toBe(30000)
  })

  it('returns null for a weekday that never occurs in perDay', () => {
    const r = { ...fixture, weekdayDays: [0, 4, 4, 4, 4, 4, 5] }
    expect(cellAt(r, 'transactions', 'perDay', 1, 10)).toBeNull()
    expect(buildPeakGrid(r, 'transactions', 'perDay').rows[0].total).toBeNull()
  })

  it('handles an empty report without NaN', () => {
    for (const m of ['transactions', 'netSales', 'avgBasket'] as const) {
      for (const v of ['perDay', 'total'] as const) {
        const g = buildPeakGrid(empty, m, v)
        expect(g.slots).toEqual([])
        expect(g.max).toBe(0)
        expect(g.rows).toHaveLength(7)
        expect(JSON.stringify(g)).not.toContain('NaN')
      }
    }
  })
})

describe('busiest', () => {
  it('picks the Minggu cell in total view', () => {
    expect(busiest(fixture, 'total')).toEqual({ weekday: 7, slot: 20, transactions: 3, netSales: 90000 })
  })
  it('breaks a transaction tie by higher net, then earlier weekday/slot', () => {
    const r: PeakHoursReport = { ...fixture, cells: [cell(3, 9, 1, 10), cell(2, 9, 1, 20), cell(1, 12, 1, 20), cell(1, 11, 1, 20)] }
    expect(busiest(r, 'total')).toMatchObject({ weekday: 1, slot: 11 })
  })
  it('lets the higher net win a transaction tie even when it sits later in the week and day', () => {
    const r: PeakHoursReport = { ...fixture, cells: [cell(1, 9, 2, 10), cell(6, 21, 2, 99)] }
    expect(busiest(r, 'total')).toMatchObject({ weekday: 6, slot: 21, netSales: 99 })
  })
  it('differs between views: perDay normalises by day count', () => {
    const r: PeakHoursReport = { ...fixture, cells: [cell(1, 10, 4, 100000), cell(2, 19, 4, 140000)] }
    expect(busiest(r, 'perDay')).toMatchObject({ weekday: 2, slot: 19, transactions: 1, netSales: 35000 })
    const tie: PeakHoursReport = { ...fixture, cells: [cell(1, 10, 4, 200000), cell(2, 19, 4, 140000)] }
    expect(busiest(tie, 'total')).toMatchObject({ weekday: 1, slot: 10 })
    expect(busiest(tie, 'perDay')).toMatchObject({ weekday: 2, slot: 19 })
  })
  it('returns null for an empty report', () => {
    expect(busiest(empty, 'total')).toBeNull()
    expect(busiest(empty, 'perDay')).toBeNull()
  })
})

describe('tables', () => {
  it('perHourRows covers the slot range, divides by the period days in perDay and shares net', () => {
    const rows = perHourRows(fixture, 'perDay')
    expect(rows).toHaveLength(16)
    const h19 = rows.find((x) => x.label === '19')!
    expect(h19.netSales).toBeCloseTo(140000 / 30)
    expect(h19.transactions).toBeCloseTo(1 / 30)
    expect(h19.avgBasket).toBe(140000)
    expect(h19.share).toBeCloseTo(140000 / 450000)
    const h11 = rows.find((x) => x.label === '11')!
    expect(h11.avgBasket).toBeNull()
    expect(h11.share).toBe(0)
  })
  it('perDayRows divides each weekday by its own day count', () => {
    const rows = perDayRows(fixture, 'perDay')
    expect(rows.map((x) => x.label)).toEqual([...WEEKDAYS])
    expect(rows[0].transactions).toBeCloseTo(2 / 5)
    expect(rows[6].netSales).toBeCloseTo(90000 / 5)
    expect(perDayRows(fixture, 'total')[6].transactions).toBe(3)
  })
  it('is empty and NaN-free for an empty report', () => {
    expect(perHourRows(empty, 'total')).toEqual([])
    expect(perHourRows(empty, 'perDay')).toEqual([])
    const days = perDayRows(empty, 'perDay')
    expect(days).toHaveLength(7)
    expect(JSON.stringify(days)).not.toContain('NaN')
    expect(days.every((d) => d.share === null && d.avgBasket === null)).toBe(true)
  })
})

describe('slotLabel / export', () => {
  it('labels slots past midnight with their raw number', () => {
    expect(slotLabel(8)).toBe('08')
    expect(slotLabel(23)).toBe('23')
    expect(slotLabel(24)).toBe('24')
    expect(slotLabel(25)).toBe('25')
  })
  it('exports one row per cell with the header keys in order', () => {
    const rows = toPeakExportRows(fixture)
    expect(rows).toHaveLength(6)
    expect(Object.keys(rows[0])).toEqual(['Hari', 'Jam', 'Transaksi', 'Penjualan bersih', 'Rata-rata keranjang', 'Rata-rata transaksi per hari', 'Rata-rata penjualan per hari'])
    expect(rows[0]).toMatchObject({ Hari: 'Senin', Jam: '09', Transaksi: 1, 'Penjualan bersih': 50000, 'Rata-rata keranjang': 50000 })
    expect(rows[0]['Rata-rata transaksi per hari']).toBeCloseTo(0.2)
    expect(rows[5]['Rata-rata penjualan per hari']).toBeCloseTo(18000)
  })
})

describe('grandTotal', () => {
  it('divides the period total by the period day count in perDay (net 450000 / 30)', () => {
    expect(grandTotal(fixture, 'netSales', 'perDay')).toBeCloseTo(15000)
    expect(grandTotal(fixture, 'transactions', 'perDay')).toBeCloseTo(8 / 30)
    expect(grandTotal(fixture, 'netSales', 'total')).toBe(450000)
    expect(grandTotal(fixture, 'avgBasket', 'perDay')).toBeCloseTo(450000 / 8)
  })
  it('is null for an empty report', () => {
    expect(grandTotal(empty, 'netSales', 'perDay')).toBeNull()
  })
})

describe('shadeStep', () => {
  it('maps value / max onto 0 (empty) and 1..5', () => {
    expect(shadeStep(null, 10)).toBe(0)
    expect(shadeStep(0, 10)).toBe(0)
    expect(shadeStep(5, 0)).toBe(0)
    expect(shadeStep(0.1, 10)).toBe(1)
    expect(shadeStep(2, 10)).toBe(1)
    expect(shadeStep(2.1, 10)).toBe(2)
    expect(shadeStep(5, 10)).toBe(3)
    expect(shadeStep(7, 10)).toBe(4)
    expect(shadeStep(10, 10)).toBe(5)
  })
})

describe('hub range helpers', () => {
  it('defaults the peak tab to the last 4 weeks only when dari and sampai are both empty', () => {
    expect(hubDayFallbacks('peak', '', '', '2026-12-03')).toEqual({ from: '2026-11-06', to: '2026-12-03' })
    expect(hubDayFallbacks('peak', '2026-11-01', '', '2026-12-03')).toEqual({ from: '2026-12-03', to: '2026-12-03' })
    expect(hubDayFallbacks('sales', '', '', '2026-12-03')).toEqual({ from: '2026-12-03', to: '2026-12-03' })
  })
  it('names the preset matching the range, else pilih', () => {
    expect(peakPresetOf('2026-11-06', '2026-12-03', '2026-12-03')).toBe('4-minggu')
    expect(peakPresetOf('2026-11-27', '2026-12-03', '2026-12-03')).toBe('7-hari')
    expect(peakPresetOf('2026-11-01', '2026-11-30', '2026-12-03')).toBe('bulan-lalu')
    expect(peakPresetOf('2026-11-02', '2026-12-03', '2026-12-03')).toBe('pilih')
  })
  it('rejects spans over 366 days inclusive', () => {
    expect(peakRangeError('2025-01-01', '2025-12-31')).toBeNull()
    expect(peakRangeError('2025-01-01', '2026-01-01')).toBeNull()
    expect(peakRangeError('2025-01-01', '2026-01-02')).toBe('Rentang maksimal 366 hari.')
    expect(peakRangeError('', '2025-12-31')).toBe('Pilih tanggal Dari dan Sampai.')
  })
})

describe('peakDateEdit', () => {
  it('writes both sides when only Sampai changes on the default range', () => {
    expect(peakDateEdit('sampai', '2026-11-30', '2026-11-06', '2026-12-03')).toEqual({ from: '2026-11-06', to: '2026-11-30' })
  })
  it('writes both sides when only Dari changes on the default range', () => {
    expect(peakDateEdit('dari', '2026-11-10', '2026-11-06', '2026-12-03')).toEqual({ from: '2026-11-10', to: '2026-12-03' })
  })
  it('keeps a cleared input as empty', () => {
    expect(peakDateEdit('sampai', '', '2026-11-06', '2026-12-03')).toEqual({ from: '2026-11-06', to: '' })
  })
})

describe('peakCellMoney', () => {
  it('drops the Rp prefix', () => {
    expect(peakCellMoney(200000)).toBe('200 rb')
    expect(peakCellMoney(1200000)).toBe('1,2 jt')
    expect(peakCellMoney(750)).toBe('750')
    expect(peakCellMoney(1_500_000_000)).toBe('1,5 M')
  })
})

describe('peakFilterSummary', () => {
  it('names the outlet and the dates', () => {
    expect(peakFilterSummary('2026-11-06', '2026-12-03', 'MV Outlet')).toEqual(['MV Outlet', '2026-11-06 sampai 2026-12-03'])
    expect(peakFilterSummary('2026-11-06', '2026-12-03', null)).toEqual(['Semua Outlet', '2026-11-06 sampai 2026-12-03'])
  })
})

describe('server totals and zero cells', () => {
  it('grandTotal uses the report totals, not the cell sum', () => {
    const r: PeakHoursReport = { ...fixture, transactions: 10, netSales: 600000 }
    expect(grandTotal(r, 'netSales', 'total')).toBe(600000)
    expect(grandTotal(r, 'transactions', 'perDay')).toBeCloseTo(10 / 30)
    expect(grandTotal(r, 'avgBasket', 'total')).toBe(60000)
  })
  it('busiest skips zero-transaction cells and is null when only those remain', () => {
    const r: PeakHoursReport = { ...fixture, cells: [cell(1, 9, 0, 500), cell(2, 10, 2, 100)] }
    expect(busiest(r, 'total')).toMatchObject({ weekday: 2, slot: 10 })
    expect(busiest({ ...fixture, cells: [cell(1, 9, 0, 500)] }, 'total')).toBeNull()
  })
})

describe('peakClockRange', () => {
  it('uses the outlet clock across midnight without changing export slots', () => {
    expect(peakClockRange(9)).toBe('09.00–10.00')
    expect(peakClockRange(23)).toBe('23.00–00.00')
    expect(peakClockRange(24)).toBe('00.00–01.00')
    expect(peakClockRange(47)).toBe('23.00–00.00')
    expect(toPeakExportRows(fixture).find(r => r.Hari === 'Jumat')?.Jam).toBe('24')
  })
})
