import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import type { components } from '@mandalika/api'
import {
  validatePromo,
  validateCode,
  violationMessage,
  decideApplyCode,
  type Violation,
} from './promoValidate'

type Promotion = components['schemas']['Promotion']
type DiscountCode = components['schemas']['DiscountCode']

// 2026-06-13 14:30 WIB == 2026-06-13 07:30 UTC. Saturday (weekday 6).
// Constructed as a UTC instant so the test is deterministic on any machine zone.
const NOW = new Date('2026-06-13T07:30:00Z')
const baseCtx = { now: NOW, outletId: 'outlet-a', subtotal: 100000, hasCustomer: false }

function promo(partial: Partial<Promotion>): Promotion {
  return {
    id: 'p1',
    name: 'P',
    type: 'fixed',
    value: 1000,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
    ...partial,
  }
}
function code(partial: Partial<DiscountCode>): DiscountCode {
  return {
    id: 'c1',
    code: 'X',
    type: 'fixed',
    value: 1000,
    usageCount: 0,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
    ...partial,
  }
}

describe('validatePromo', () => {
  const cases: { name: string; row: Partial<Promotion>; want: Violation[] }[] = [
    { name: 'all empty passes', row: {}, want: [] },
    { name: 'not started', row: { startDate: '2026-06-20' }, want: ['not_started'] },
    { name: 'expired', row: { endDate: '2026-06-01' }, want: ['expired'] },
    { name: 'date window inclusive ok', row: { startDate: '2026-06-13', endDate: '2026-06-13' }, want: [] },
    { name: 'below min', row: { minPurchase: 150000 }, want: ['below_min_purchase'] },
    { name: 'min exact ok', row: { minPurchase: 100000 }, want: [] },
    { name: 'wrong day', row: { activeDays: [1, 2, 3] }, want: ['wrong_day'] },
    { name: 'right day ok', row: { activeDays: [6] }, want: [] },
    { name: 'outside hours', row: { activeFromHour: '09:00', activeToHour: '12:00' }, want: ['outside_hours'] },
    { name: 'inside hours ok', row: { activeFromHour: '09:00', activeToHour: '17:00' }, want: [] },
    { name: 'hour boundary inclusive', row: { activeFromHour: '14:30', activeToHour: '14:30' }, want: [] },
    { name: 'only one hour set = no gate', row: { activeFromHour: '09:00' }, want: [] },
    { name: 'wrong outlet', row: { outletIds: ['outlet-b'] }, want: ['wrong_outlet'] },
    { name: 'right outlet ok', row: { outletIds: ['outlet-a', 'outlet-b'] }, want: [] },
  ]
  for (const tc of cases) {
    it(tc.name, () => {
      expect(validatePromo(promo(tc.row), baseCtx)).toEqual(tc.want)
    })
  }
})

describe('validateCode', () => {
  const cases: { name: string; row: Partial<DiscountCode>; want: Violation[] }[] = [
    { name: 'all empty passes', row: {}, want: [] },
    { name: 'expired', row: { endDate: '2026-06-01' }, want: ['expired'] },
    { name: 'below min', row: { minPurchase: 150000 }, want: ['below_min_purchase'] },
    { name: 'usage limit reached', row: { usageLimit: 2, usageCount: 2 }, want: ['usage_limit_reached'] },
    { name: 'usage under limit ok', row: { usageLimit: 2, usageCount: 1 }, want: [] },
    { name: 'usage limit zero = unlimited', row: { usageLimit: 0, usageCount: 99 }, want: [] },
    { name: 'nil limit = unlimited', row: { usageCount: 99 }, want: [] },
    { name: 'requires customer when capped + no customer', row: { perCustomerLimit: 1 }, want: ['requires_customer'] },
  ]
  for (const tc of cases) {
    it(tc.name, () => {
      expect(validateCode(code(tc.row), baseCtx)).toEqual(tc.want)
    })
  }
  it('capped code passes when a customer is selected', () => {
    const ctx = { ...baseCtx, hasCustomer: true }
    expect(validateCode(code({ perCustomerLimit: 1 }), ctx)).toEqual([])
  })

  // SP-Code-4 T3: a code assigned to a specific customer (customerId != null)
  // must only validate for that exact customer.
  it('assigned + matching customer ok', () => {
    const ctx = { ...baseCtx, hasCustomer: true, customerId: 'cust-1' }
    expect(validateCode(code({ customerId: 'cust-1' }), ctx)).toEqual([])
  })
  it('assigned + wrong customer', () => {
    const ctx = { ...baseCtx, hasCustomer: true, customerId: 'cust-1' }
    expect(validateCode(code({ customerId: 'cust-2' }), ctx)).toEqual(['wrong_customer'])
  })
  it('assigned + no customer', () => {
    expect(validateCode(code({ customerId: 'cust-1' }), baseCtx)).toEqual(['wrong_customer'])
  })
})

describe('violationMessage', () => {
  const all: Violation[] = [
    'not_started', 'expired', 'below_min_purchase',
    'wrong_day', 'outside_hours', 'wrong_outlet', 'usage_limit_reached',
    'code_only', 'requires_customer', 'wrong_customer',
  ]
  it('returns a non-empty Indonesian string for every violation', () => {
    for (const v of all) {
      expect(violationMessage(v).length).toBeGreaterThan(0)
    }
  })
})

// ---------------------------------------------------------------------------
// decideApplyCode — linked-code (SP-Promo-3c) tests
// ---------------------------------------------------------------------------

describe('decideApplyCode — linked codes', () => {
  // A BOGO promotion that is code_only (hidden from panel, reached via code)
  const linkedPromo: components['schemas']['Promotion'] = {
    id: 'p1',
    name: 'ATM BOGO',
    type: 'bogo',
    value: 0,
    applicableProductIds: ['atm'],
    isActive: true,
    codeOnly: true,
    createdAt: '2026-01-01T00:00:00Z',
  }

  // A code whose own type/value should be IGNORED because it links to a promotion
  const linkedCode: components['schemas']['DiscountCode'] = {
    id: 'c1',
    code: 'ATM100',
    promotionId: 'p1',
    type: 'fixed',
    value: 999, // must be ignored; promotion mechanics take over
    usageLimit: 1,
    usageCount: 0,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  }

  // An unlinked code — today's flat-value behavior must be unchanged
  const unlinkedCode: components['schemas']['DiscountCode'] = {
    id: 'c2',
    code: 'FLAT10K',
    type: 'fixed',
    value: 10000,
    usageCount: 0,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  }

  it('linked code inherits promotion mechanics (type, value, isBOGO)', () => {
    const result = decideApplyCode('ATM100', [linkedCode], baseCtx, [linkedPromo])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Must NOT use the code's own value (999) / type (fixed)
    expect(result.code.value).toBe(0)
    expect(result.code.type).toBe('bogo')
    // Must carry promotion metadata
    expect(result.code.promotion).toBeDefined()
    expect(result.code.promotion?.id).toBe('p1')
    expect(result.code.promotion?.isBOGO).toBe(true)
    expect(result.code.promotion?.applicableProductIds).toEqual(['atm'])
  })

  it('linked code carries the promotion size limit', () => {
    const result = decideApplyCode('ATM100', [linkedCode], baseCtx, [{ ...linkedPromo, applicableVariantKeys: ['a::50 ml'] }])
    expect(result.ok && result.code.promotion?.applicableVariantKeys).toEqual(['a::50 ml'])
  })

  it('linked code is rejected when the underlying promotion is expired', () => {
    const expiredPromo: components['schemas']['Promotion'] = {
      ...linkedPromo,
      endDate: '2026-01-01', // past relative to NOW (2026-06-13)
    }
    const result = decideApplyCode('ATM100', [linkedCode], baseCtx, [expiredPromo])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason.length).toBeGreaterThan(0)
  })

  it('linked code is rejected when the promotion is not found in the list', () => {
    // Pass empty promotions list — linked promotion unavailable
    const result = decideApplyCode('ATM100', [linkedCode], baseCtx, [])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason.length).toBeGreaterThan(0)
  })

  it('unlinked code returns its own value and type unchanged', () => {
    const result = decideApplyCode('FLAT10K', [unlinkedCode], baseCtx, [linkedPromo])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.code.value).toBe(10000)
    expect(result.code.type).toBe('fixed')
    expect(result.code.promotion).toBeUndefined()
  })

  it('unlinked code carries its own combinable flag (missing flag = exclusive)', () => {
    const base: DiscountCode = { id: 'u1', code: 'FLAT', type: 'fixed', value: 5000, usageCount: 0, isActive: true, createdAt: '2026-01-01T00:00:00Z' } as DiscountCode
    const yes = decideApplyCode('FLAT', [{ ...base, combinable: true }], baseCtx, [])
    const no = decideApplyCode('FLAT', [{ ...base, combinable: false }], baseCtx, [])
    const unset = decideApplyCode('FLAT', [base], baseCtx, [])
    if (!yes.ok || !no.ok || !unset.ok) throw new Error('expected ok')
    expect([yes.code.combinable, no.code.combinable, unset.code.combinable]).toEqual([true, false, false])
  })

  it('code search is case-insensitive for linked codes', () => {
    const result = decideApplyCode('atm100', [linkedCode], baseCtx, [linkedPromo])
    expect(result.ok).toBe(true)
  })

  // I1 regression: a non-combinable promotion linked to a combinable code must
  // yield combinable:false on the applied code (promotion wins, not the raw code).
  it('linked code inherits promotion combinable=false even when code.combinable=true', () => {
    const nonCombinablePromo: Promotion = { ...linkedPromo, combinable: false }
    const combinableCode: components['schemas']['DiscountCode'] = {
      ...linkedCode,
      combinable: true, // code says combinable — but promotion overrides
    }
    const result = decideApplyCode('ATM100', [combinableCode], baseCtx, [nonCombinablePromo])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Must carry the promotion's combinable, not the code's
    expect(result.code.combinable).toBe(false)
  })

  // I1 corollary: a combinable promotion linked to a non-combinable code must
  // yield combinable:true (promotion wins in both directions).
  it('linked code inherits promotion combinable=true even when code.combinable=false', () => {
    const combinablePromo: Promotion = { ...linkedPromo, combinable: true }
    const nonCombinableCode: components['schemas']['DiscountCode'] = {
      ...linkedCode,
      combinable: false,
    }
    const result = decideApplyCode('ATM100', [nonCombinableCode], baseCtx, [combinablePromo])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.code.combinable).toBe(true)
  })
})

// A28 Phase B: gating follows the OUTLET's local clock. Same fixture is read by Go
// TestPromoTimezoneVectors (service/promo_timezone_test.go) and the PG order gate.
type TzVector = { name: string; kind: 'promo' | 'code'; tz: string; at: string; row: Record<string, unknown>; want: Violation[] }
const tzVectors: TzVector[] = JSON.parse(
  readFileSync(new URL('../../../../backend/internal/service/testdata/promo_timezone_vectors.json', import.meta.url), 'utf8'),
)

describe('outlet-local promo clock (shared Go/TS vectors)', () => {
  it('fixture is pinned', () => expect(tzVectors).toHaveLength(16))
  for (const tc of tzVectors) {
    it(tc.name, () => {
      const ctx = { now: new Date(tc.at), outletId: 'outlet-a', subtotal: 100000, hasCustomer: false, timezone: tc.tz }
      const got = tc.kind === 'promo' ? validatePromo(promo(tc.row as Partial<Promotion>), ctx) : validateCode(code(tc.row as Partial<DiscountCode>), ctx)
      expect(got).toEqual(tc.want)
    })
  }
  it('absent timezone defaults to Asia/Jakarta (old server bundle)', () => {
    const ctx = { now: new Date('2026-10-19T02:30:00Z'), outletId: 'o', subtotal: 1, hasCustomer: false }
    expect(validatePromo(promo({ activeFromHour: '10:00', activeToHour: '12:00' }), ctx)).toEqual(['outside_hours'])
  })
  it('unknown timezone falls back to Asia/Jakarta, never throws', () => {
    const ctx = { now: new Date('2026-10-19T02:30:00Z'), outletId: 'o', subtotal: 1, hasCustomer: false, timezone: 'Europe/London' }
    expect(validatePromo(promo({ activeFromHour: '10:00', activeToHour: '12:00' }), ctx)).toEqual(['outside_hours'])
  })
})
