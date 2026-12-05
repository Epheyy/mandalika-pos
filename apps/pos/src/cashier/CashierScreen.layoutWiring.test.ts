import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Source-wiring guards: CashierScreen is too heavy to mount in a unit test.
const src = readFileSync(new URL('./CashierScreen.tsx', import.meta.url), 'utf8')

describe('CashierScreen layout wiring', () => {
  it('holds a pulled layout while the cart has lines', () => {
    expect(src).toContain('useAppliedLayout(snapshot.posLayout, state.cart.length === 0)')
  })
  it('routes a quick tap through handleProductTap with one unit of that size', () => {
    expect(src).toContain('onQuickTap={(product, size) => handleProductTap(product, { [size]: 1 })}')
  })
})
