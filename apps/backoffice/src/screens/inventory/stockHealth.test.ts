import { describe, expect, it } from 'vitest'
import { encodeSku } from './kartuStokUrl'
import {
  DEAD_DAY_CHOICES,
  avgDailyLabel,
  daysOfInventoryLabel,
  deadDayOptions,
  inTransitLabel,
  lastSoldLine,
  relativeDaysLabel,
  stockHealthIndex,
  visibleStockRows,
} from './stockHealth'

describe('deadDayOptions', () => {
  it('keeps the fixed choices when the saved value is one of them', () => {
    expect(deadDayOptions(90)).toEqual([30, 60, 90, 180, 365])
    expect(DEAD_DAY_CHOICES).toEqual([30, 60, 90, 180, 365])
  })
  it('adds an unlisted saved value once, sorted', () => {
    expect(deadDayOptions(45)).toEqual([30, 45, 60, 90, 180, 365])
  })
})

describe('stockHealthIndex', () => {
  it('keys rows like encodeSku', () => {
    const row = { productId: 'p1', variantSize: '30|ml', inTransit: 2 }
    expect(stockHealthIndex([row]).get(encodeSku(row))).toBe(row)
  })
})

describe('inTransitLabel', () => {
  it('shows - for 0 or absent, else the number', () => {
    expect(inTransitLabel(0)).toBe('-')
    expect(inTransitLabel(undefined)).toBe('-')
    expect(inTransitLabel(12)).toBe('12')
  })
})

describe('avgDailyLabel', () => {
  it('formats the daily average with a decimal comma', () => {
    expect(avgDailyLabel(35, 30)).toBe('1,2/hari')
    expect(avgDailyLabel(0, 30)).toBe('0/hari')
    expect(avgDailyLabel(30, 10)).toBe('3/hari')
    expect(avgDailyLabel(1, 30)).toBe('<0,1/hari')
  })
})

describe('daysOfInventoryLabel', () => {
  it('shows - when absent', () => {
    expect(daysOfInventoryLabel(undefined)).toBe('-')
    expect(daysOfInventoryLabel(0)).toBe('0 hari')
    expect(daysOfInventoryLabel(12)).toBe('12 hari')
  })
})

describe('relativeDaysLabel', () => {
  it('reads days, months and years', () => {
    expect(relativeDaysLabel(0)).toBe('hari ini')
    expect(relativeDaysLabel(1)).toBe('kemarin')
    expect(relativeDaysLabel(2)).toBe('2 hari lalu')
    expect(relativeDaysLabel(29)).toBe('29 hari lalu')
    expect(relativeDaysLabel(30)).toBe('1 bln lalu')
    expect(relativeDaysLabel(95)).toBe('3 bln lalu')
    expect(relativeDaysLabel(364)).toBe('12 bln lalu')
    expect(relativeDaysLabel(365)).toBe('1 thn lalu')
    expect(relativeDaysLabel(800)).toBe('2 thn lalu')
  })
})

describe('lastSoldLine', () => {
  it('says when it last sold or that it never did', () => {
    expect(lastSoldLine(1)).toBe('terjual kemarin')
    expect(lastSoldLine(45)).toBe('terjual 1 bln lalu')
    expect(lastSoldLine(undefined)).toBe('belum pernah terjual')
  })
})

describe('visibleStockRows', () => {
  const rows = [{ productId: 'a', variantSize: '1' }, { productId: 'b', variantSize: '2' }]
  const idx = stockHealthIndex([{ productId: 'b', variantSize: '2', inTransit: 0, dead: true }])
  it('keeps every row while the health read has not loaded', () => {
    expect(visibleStockRows(rows, new Map(), true, false)).toEqual(rows)
  })
  it('narrows to dead rows once loaded', () => {
    expect(visibleStockRows(rows, idx, true, true)).toEqual([rows[1]])
    expect(visibleStockRows(rows, idx, false, true)).toEqual(rows)
  })
})
