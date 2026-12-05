import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components } from '@mandalika/api'

type SyncPosLayout = components['schemas']['SyncPosLayout']

// No DOM test environment here, so React's useState is replaced by a one-cell store that behaves like the
// real hook for this case: state persists between renders and a set during render triggers an immediate re-render.
const cell: { value: unknown; set: boolean } = { value: undefined, set: false }
vi.mock('react', () => ({
  useState: (init: unknown) => {
    if (!cell.set) { cell.value = init; cell.set = true }
    return [cell.value, (v: unknown) => { cell.value = v; rerenderRequested = true }]
  },
}))
let rerenderRequested = false

import { useAppliedLayout } from './useAppliedLayout'

function render(incoming: SyncPosLayout | undefined, cartEmpty: boolean): SyncPosLayout | undefined {
  let out: SyncPosLayout | undefined
  do {
    rerenderRequested = false
    out = useAppliedLayout(incoming, cartEmpty)
  } while (rerenderRequested)
  return out
}

function layout(over: Partial<SyncPosLayout> = {}): SyncPosLayout {
  return {
    id: 'L1', name: 'Ramai', version: 1, fontSize: 'md', gridCols: 4,
    showPrice: true, showStock: true, showVariants: true,
    categoryOrder: [], hiddenCategoryIds: [], productOrder: [], quickButtons: [], ...over,
  }
}

describe('useAppliedLayout', () => {
  beforeEach(() => { cell.value = undefined; cell.set = false })

  it('holds changed content mid-sale and adopts it once the cart empties', () => {
    const first = layout()
    const changed = layout({ gridCols: 2 })
    expect(render(first, false)).toBe(first)
    expect(render(changed, false)).toBe(first)
    expect(render(changed, true)).toBe(changed)
    expect(render(changed, false)).toBe(changed)
  })

  it('keeps the same reference for identical content in a new object', () => {
    const first = layout()
    expect(render(first, true)).toBe(first)
    expect(render(layout(), true)).toBe(first)
    expect(render(layout(), false)).toBe(first)
  })
})
