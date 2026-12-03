import { describe, expect, it } from 'vitest'
import {
  pointsPerThousandError,
  receiptCopiesError,
  redemptionRateError,
  unitCostError,
  defaultUnitCostError,
  wholeQtyError,
  voidWindowError,
  loginHistoryDaysError,
  deadStockDaysError,
  leadTimeDaysError,
  coverDaysError,
  safetyDaysError,
} from './inputRules'

describe('loyalty rate rules', () => {
  it('rejects negative, zero, empty and out-of-range rates', () => {
    for (const v of [-1, 0, NaN, undefined, 1001]) expect(pointsPerThousandError(v)).not.toBeNull()
    for (const v of [-5, 0, NaN, undefined, 100001]) expect(redemptionRateError(v)).not.toBeNull()
  })
  it('accepts sensible rates', () => {
    expect(pointsPerThousandError(1)).toBeNull()
    expect(pointsPerThousandError(0.5)).toBeNull()
    expect(redemptionRateError(100)).toBeNull()
  })
})

describe('receipt copies rule', () => {
  it('only allows whole numbers 1-5 (or unset)', () => {
    for (const v of [0, 6, -1, 2.5, NaN]) expect(receiptCopiesError(v)).not.toBeNull()
    for (const v of [1, 3, 5, undefined, null]) expect(receiptCopiesError(v)).toBeNull()
  })
})

describe('goods-in field rules', () => {
  it('quantity: whole and positive, empty means no line', () => {
    expect(wholeQtyError('')).toBeNull()
    expect(wholeQtyError('3')).toBeNull()
    expect(wholeQtyError('1.5')).toContain('bulat')
    expect(wholeQtyError('0')).toBeNull() // 0 = skip the line
    expect(wholeQtyError('-2')).toContain('negatif')
    expect(wholeQtyError('abc')).not.toBeNull()
  })
  it('unit cost: optional, zero allowed, never negative', () => {
    expect(unitCostError('')).toBeNull()
    expect(unitCostError('0')).toBeNull()
    expect(unitCostError('12500.5')).toBeNull()
    expect(unitCostError('-1')).toContain('negatif')
    expect(unitCostError('x')).not.toBeNull()
  })
})

describe('ingredient default unit cost', () => {
  it('optional, zero allowed, never negative or non-finite', () => {
    expect(defaultUnitCostError('')).toBeNull()
    expect(defaultUnitCostError('0')).toBeNull()
    expect(defaultUnitCostError('12500.5')).toBeNull()
    expect(defaultUnitCostError('-1')).toContain('negatif')
    expect(defaultUnitCostError('x')).not.toBeNull()
    expect(defaultUnitCostError('Infinity')).not.toBeNull()
    expect(defaultUnitCostError('1e20')).toContain('terlalu besar')
  })
})

describe('voidWindowError', () => {
  it('voidWindowError rejects 0, 31, 2.5', () => {
    for (const v of [0, 31, 2.5, NaN]) expect(voidWindowError(v)).toBe('Batas waktu pembatalan harus 1–30 hari.')
  })
  it('accepts 1, 7 and 30', () => {
    for (const v of [1, 7, 30]) expect(voidWindowError(v)).toBeNull()
  })
})

describe('loginHistoryDaysError', () => {
  it('rejects 29, 731, 30.5 and NaN with the 30-730 message', () => {
    for (const v of [29, 731, 30.5, NaN]) expect(loginHistoryDaysError(v)).toBe('Isi 30-730 hari.')
  })
  it('accepts 30, 180 and 730', () => {
    for (const v of [30, 180, 730]) expect(loginHistoryDaysError(v)).toBeNull()
  })
})

describe('deadStockDaysError', () => {
  it('rejects 6, 366, NaN and 12.5', () => {
    for (const v of [6, 366, NaN, 12.5]) expect(deadStockDaysError(v)).toBe('Batas stok mati harus 7–365 hari.')
  })
  it('accepts 7, 90 and 365', () => {
    for (const v of [7, 90, 365]) expect(deadStockDaysError(v)).toBeNull()
  })
})

describe('Saran stok day rules', () => {
  const cases: [string, (v: number) => string | null, number[], number[], string][] = [
    ['leadTimeDaysError', leadTimeDaysError, [0, 61, NaN, 2.5], [1, 3, 60], 'Lead time harus 1–60 hari.'],
    ['coverDaysError', coverDaysError, [0, 91, NaN, 2.5], [1, 14, 90], 'Hari cakupan harus 1–90 hari.'],
    ['safetyDaysError', safetyDaysError, [-1, 31, NaN, 2.5], [0, 3, 30], 'Stok pengaman harus 0–30 hari.'],
  ]
  for (const [name, fn, bad, good, msg] of cases) {
    it(`${name} rejects out of range, NaN and fractions`, () => {
      for (const v of bad) expect(fn(v)).toBe(msg)
    })
    it(`${name} accepts the range`, () => {
      for (const v of good) expect(fn(v)).toBeNull()
    })
  }
})
