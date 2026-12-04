import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { refundGroups } from './saleLineData'

type Promotion = components['schemas']['Promotion']
type CartItem = components['schemas']['CartItem']
interface Case {
  name: string
  promos: { id: string; type: string; bxgyConfig?: { buyProductIds: string[]; getProductIds: string[] } }[]
  lines: { productId: string; variantSize: string; bundleGroup: number | null; isReward: boolean; rewardPromotionId: string | null }[]
  groups: (string | null)[]
}

// Same fixture file is read by Go TestRefundGroupsSpinGolden. Never edit it to match an engine.
const cases = JSON.parse(readFileSync(new URL('../../../../backend/internal/service/testdata/spin_refund_groups_golden.json', import.meta.url), 'utf8')) as Case[]

it('spin refund group fixture count is pinned', () => expect(cases).toHaveLength(5))

describe('shared Go and TypeScript spin refund groups', () => {
  for (const c of cases) {
    it(c.name, () => {
      const promos = new Map(c.promos.map((p) => [p.id, { ...p, name: p.id, isActive: true, createdAt: '' } as unknown as Promotion]))
      const cart = c.lines.map((l) => ({
        productId: l.productId, productName: l.productId, variantSize: l.variantSize, price: 0, quantity: 1, subtotal: 0,
        isReward: l.isReward, ...(l.rewardPromotionId ? { rewardPromotionId: l.rewardPromotionId } : {}),
        ...(l.bundleGroup != null ? { bundleGroup: l.bundleGroup } : {}),
      })) as unknown as CartItem[]
      expect(refundGroups(cart, (id) => promos.get(id))).toEqual(c.groups)
    })
  }
})
