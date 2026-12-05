import { describe, expect, it } from 'vitest'
import { cartColumnShown, catalogTopSlotShown } from './cartColumn'

describe('cartColumnShown', () => {
  it('is always shown on wide screens and only with items on narrow ones', () => {
    expect(cartColumnShown(true, 0)).toBe(true)
    expect(cartColumnShown(false, 0)).toBe(false)
    expect(cartColumnShown(false, 2)).toBe(true)
  })
})

describe('catalogTopSlotShown', () => {
  it('keeps the chip and held orders in the catalogue only on narrow screens with an empty cart', () => {
    expect(catalogTopSlotShown(false, 0)).toBe(true)
    expect(catalogTopSlotShown(true, 0)).toBe(false)
    expect(catalogTopSlotShown(false, 1)).toBe(false)
  })
})
