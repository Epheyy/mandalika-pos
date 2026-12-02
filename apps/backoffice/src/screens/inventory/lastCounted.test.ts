import { describe, expect, it } from 'vitest'
import { encodeSku } from './kartuStokUrl'
import { daysSince, lastCountedIndex, lastCountedLabel } from './lastCounted'

const NOW = '2026-12-02T01:00:00Z'

describe('daysSince', () => {
  it('counts whole days in the outlet zone', () => {
    expect(daysSince('2026-11-30T17:30:00Z', 'Asia/Jakarta', NOW)).toBe(1)
    expect(daysSince('2026-11-30T16:30:00Z', 'Asia/Jakarta', NOW)).toBe(2)
    expect(daysSince('2026-11-30T16:30:00Z', 'Asia/Jayapura', NOW)).toBe(1)
    expect(daysSince('2026-12-01T18:00:00Z', 'Asia/Jakarta', NOW)).toBe(0)
  })
})

describe('lastCountedLabel', () => {
  it('says Belum pernah when there is no count', () => {
    expect(lastCountedLabel(undefined, 'Asia/Jakarta', NOW)).toBe('Belum pernah')
  })
  it('says Hari ini for the same day', () => {
    expect(lastCountedLabel('2026-12-01T18:00:00Z', 'Asia/Jakarta', NOW)).toBe('Hari ini')
  })
  it('shows DD/MM/YYYY and days since', () => {
    expect(lastCountedLabel('2026-11-12T03:00:00Z', 'Asia/Jakarta', '2026-12-02T03:00:00Z')).toBe('12/11/2026 · 20 hari')
  })
})

describe('lastCountedIndex', () => {
  it('keys rows like encodeSku', () => {
    const idx = lastCountedIndex([{ productId: 'p1', variantSize: '30|ml', lastCountedAt: '2026-11-12T03:00:00Z' }])
    expect(idx.get(encodeSku({ productId: 'p1', variantSize: '30|ml' }))).toBe('2026-11-12T03:00:00Z')
    expect(idx.size).toBe(1)
  })
})
