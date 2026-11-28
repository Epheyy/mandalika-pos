import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { effectivePrices, priceFor, type PriceTable } from './effectivePrices'

type GoldenCase = {
  name: string
  standar: PriceTable
  group: PriceTable | null
  expected: PriceTable
  priceFor: { line: string; size: string; price: number; ok: boolean }[]
}

const golden = JSON.parse(
  readFileSync(
    new URL('../../../../../backend/internal/bundles/testdata/effective_golden.json', import.meta.url),
    'utf8',
  ),
) as GoldenCase[]

// The exact set of golden cases; the Go test asserts the same set.
const GOLDEN_CASE_NAMES = [
  'owner_example',
  'owner_example_group_without_size',
  'default_group',
  'partial_sizes',
  'same_line_both_sides',
  'line_overrides_both_sides',
  'mock_screen',
  'group_size_not_in_standar_ignored',
  'group_line_without_group_size_ignored',
]

describe('effectivePrices (golden parity with Go bundles.Effective)', () => {
  it('holds exactly the expected golden cases', () => {
    expect(golden.map((c) => c.name).sort()).toEqual([...GOLDEN_CASE_NAMES].sort())
  })

  for (const c of golden) {
    it(c.name, () => {
      const got = effectivePrices(c.standar, c.group)
      expect(got).toEqual(c.expected)
      for (const inner of Object.values(got.lines)) expect(Object.keys(inner).length).toBeGreaterThan(0)
      for (const row of c.priceFor) {
        expect(priceFor(got, row.line, row.size), `${row.line} ${row.size}`).toBe(row.ok ? row.price : null)
      }
    })
  }

  it('never mutates its inputs', () => {
    const standar: PriceTable = {
      standard: { '100ml': 1050000, '120ml': 1200000 },
      lines: { EXT: { '120ml': 1500000 }, PI: { '100ml': 1100000 } },
    }
    const group: PriceTable = {
      standard: { '120ml': 1400000, '130ml': 1600000 },
      lines: { PI: { '120ml': 1450000 } },
    }
    const standarBefore = structuredClone(standar)
    const groupBefore = structuredClone(group)
    effectivePrices(standar, group)
    expect(standar).toEqual(standarBefore)
    expect(group).toEqual(groupBefore)
  })
})
