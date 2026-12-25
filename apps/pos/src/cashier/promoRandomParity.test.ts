import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { calcPromoDiscount, computePricing, type PricingInput } from './pricing'
import { discountComponents, withSaleLineData } from './saleLineData'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
type Case = {
  cart: { productId: string; variantSize: string; price: number; quantity: number; subtotal: number; bundleGroup?: number; isReward?: boolean }[]
  promotions: Partial<Promotion>[]
  manual: { type: 'percentage' | 'fixed'; value: number }
  settings: { taxEnabled: boolean; taxRate: number; roundingEnabled: boolean; roundingType: string }
  expected: { perPromo: number[]; discountAmount: number; total: number; components: { amount: number; eligible: number[] | null }[]; nets: number[] | null }
}
// Random carts from a fixed seed, written by Go TestPromoRandomGolden (which explains how to regenerate).
const path = process.env.PROMO_RANDOM_FILE ?? new URL('../../../../backend/internal/service/testdata/promo_random_golden.json', import.meta.url)
const golden: Case[] = JSON.parse(readFileSync(path, 'utf8'))

function run(c: Case): Case['expected'] {
  const cart = c.cart.map((l) => ({ ...l, productName: l.productId })) as CartItem[]
  const appliedPromotions = c.promotions.map((p) => ({ name: p.id!, isActive: true, createdAt: '', ...p }) as Promotion)
  const applied = { cart, appliedPromotions, appliedPromoCodes: [], discountType: c.manual.type, discountRunning: c.manual.value }
  const r = computePricing({
    ...applied, surchargeType: 'fixed', surchargeRunning: 0, settings: c.settings as unknown as PricingInput['settings'],
    loyalty: { enabled: false, pointsPerThousand: 0, redemptionRate: 0 } as PricingInput['loyalty'], hasCustomer: false, pointsRedeemed: 0, customerPoints: 0,
  })
  const subtotal = cart.reduce((s, l) => s + l.subtotal, 0)
  const lines = withSaleLineData({ ...applied, total: r.total, knownPromotions: appliedPromotions })
  return {
    perPromo: appliedPromotions.map((p) => calcPromoDiscount(p, cart, subtotal)),
    discountAmount: r.discountAmount,
    total: r.total,
    components: discountComponents(applied).map((d) => ({ amount: d.amount, eligible: d.eligible ? [...d.eligible] : null })),
    nets: lines ? lines.map((l) => (l as { netAmount: number }).netAmount) : null,
  }
}

describe('random carts priced the same by the Go and TypeScript engines', () => {
  it('reads cases', () => expect(golden.length).toBeGreaterThanOrEqual(150))
  it('total, discount per promo, components and share per line', () => {
    const differing = golden.flatMap((c, i) => {
      const got = run(c)
      return JSON.stringify(got) === JSON.stringify(c.expected) ? [] : [{ i, got, want: c.expected }]
    })
    expect(differing.slice(0, 3)).toEqual([])
    expect(differing).toHaveLength(0)
  })
})
