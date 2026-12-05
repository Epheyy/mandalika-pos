import { describe, expect, it } from 'vitest'
import type { components } from '@mandalika/api'
import { Snapshot } from './snapshot'
import { controllableKV } from './testFixtures/controllableKV'

type Bundle = components['schemas']['SyncPullBundle']
type PosLayout = components['schemas']['SyncPosLayout']

const POS_LAYOUT: PosLayout = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Ramai',
  version: 2,
  fontSize: 'lg',
  gridCols: 3,
  showPrice: true,
  showStock: false,
  showVariants: true,
  categoryOrder: ['c1'],
  hiddenCategoryIds: ['c2'],
  productOrder: ['p1'],
  quickButtons: [{ variantId: '00000000-0000-4000-8000-000000000003', productId: 'p1', size: 'M' }],
}

describe('posLayout in the persisted snapshot', () => {
  it('survives a reload from storage', () => {
    const { kv } = controllableKV()
    new Snapshot(kv).replace({ version: 3, posLayout: POS_LAYOUT } as Bundle)
    expect(new Snapshot(kv).get().posLayout).toEqual(POS_LAYOUT)
  })

  it('is absent for a bundle from an older server', () => {
    const { kv } = controllableKV()
    new Snapshot(kv).replace({ version: 3 } as Bundle)
    expect(new Snapshot(kv).get().posLayout).toBeUndefined()
  })
})
