import { describe, expect, it } from 'vitest'
import type { BottleTargetRow } from '@mandalika/api'
import {
  baseTarget,
  changedRows,
  clearedRows,
  dirtyItems,
  fillFromPrevious,
  lastEditText,
  overrideDateLabel,
  parseTarget,
  rowError,
  rowTotals,
  toDraft,
  withOverrides,
  withValue,
} from './targetDraft'

const M = '2026-10'
const plan = { monThu: 12, friday: 15, saturday: 20, sunday: 18, overrides: {} }
const row = (over: Partial<BottleTargetRow> = {}): BottleTargetRow => ({ outletId: 'a', outletName: 'Outlet A', onPos: true, version: 3, target: plan, ...over })
const unsetRow = (id = 'b'): BottleTargetRow => ({ outletId: id, outletName: `Outlet ${id.toUpperCase()}`, onPos: true, version: 0 })

describe('parseTarget', () => {
  it('accepts whole numbers 0..100000, with or without dot grouping', () => {
    expect(parseTarget('0')).toBe(0)
    expect(parseTarget('1250')).toBe(1250)
    expect(parseTarget('1.250')).toBe(1250)
    expect(parseTarget(' 12 ')).toBe(12)
    expect(parseTarget('100.000')).toBe(100000)
  })
  it('refuses decimals, negatives, text, bad grouping and anything above the limit', () => {
    for (const bad of ['12,5', '12.5', '-1', 'abc', '', '1.25', '1e3', '100001', '100.001', '1,250', '+5']) expect(parseTarget(bad)).toBeNull()
  })
})

describe('toDraft', () => {
  it('turns a plan into text and an unset row into empty fields', () => {
    const [a, b] = toDraft([row({ target: { ...plan, overrides: { '2026-10-09': 30 } } }), unsetRow()])
    expect(a.values).toEqual({ monThu: '12', friday: '15', saturday: '20', sunday: '18' })
    expect(a.overrides).toEqual({ '2026-10-09': 30 })
    expect(b.values).toEqual({ monThu: '', friday: '', saturday: '', sunday: '' })
    expect(b.version).toBe(0)
  })
})

describe('rowError', () => {
  it('is fine when all four are empty without exceptions, or all four are valid', () => {
    expect(rowError(toDraft([unsetRow()])[0], M)).toBeNull()
    expect(rowError(toDraft([row()])[0], M)).toBeNull()
  })
  it('asks for all four when only some are filled, or when exceptions have no plan', () => {
    const partly = withValue(toDraft([unsetRow()]), 'b', 'friday', '10')[0]
    expect(rowError(partly, M)).toBe('Isi keempat target harian.')
    const orphan = withOverrides(toDraft([unsetRow()]), 'b', { '2026-10-09': 30 })[0]
    expect(rowError(orphan, M)).toBe('Isi keempat target harian.')
  })
  it('names the bad field, and refuses an exception outside the month or out of range', () => {
    const bad = withValue(toDraft([row()]), 'a', 'sunday', '12,5')[0]
    expect(rowError(bad, M)).toBe('Target M harus bilangan bulat 0 sampai 100.000.')
    expect(rowError(withOverrides(toDraft([row()]), 'a', { '2026-11-02': 5 })[0], M)).toBe('Tanggal 2026-11-02 di luar bulan ini.')
    expect(rowError(withOverrides(toDraft([row()]), 'a', { '2026-10-02': -3 })[0], M)).toContain('bilangan bulat')
  })
})

describe('changes', () => {
  const saved = [row(), unsetRow('b'), row({ outletId: 'c', outletName: 'Outlet C', version: 1 })]
  it('finds only the rows that differ, comparing numbers rather than text', () => {
    let d = toDraft(saved)
    expect(changedRows(saved, d)).toEqual([])
    d = withValue(d, 'a', 'monThu', '12')
    d = withValue(d, 'c', 'friday', '1.5')
    expect(changedRows(saved, d).map((r) => r.outletId)).toEqual(['c'])
    d = withValue(d, 'a', 'monThu', ' 012 ')
    expect(changedRows(saved, d).map((r) => r.outletId)).toEqual(['c'])
  })
  it('sends only changed rows, with their version, and no target for an emptied row', () => {
    let d = toDraft(saved)
    d = withValue(d, 'a', 'monThu', '14')
    for (const g of ['monThu', 'friday', 'saturday', 'sunday'] as const) d = withValue(d, 'c', g, '')
    for (const [g, v] of [['monThu', '1'], ['friday', '2'], ['saturday', '3'], ['sunday', '4']] as const) d = withValue(d, 'b', g, v)
    const items = dirtyItems(saved, d)
    expect(items).toEqual([
      { outletId: 'a', version: 3, target: { ...plan, monThu: 14, overrides: {} } },
      { outletId: 'b', version: 0, target: { monThu: 1, friday: 2, saturday: 3, sunday: 4, overrides: {} } },
      { outletId: 'c', version: 1 },
    ])
    expect(Object.keys(items[2])).not.toContain('target')
    expect(clearedRows(saved, d).map((r) => r.outletName)).toEqual(['Outlet C'])
  })
  it('never sends a half-filled row', () => {
    const d = withValue(toDraft(saved), 'b', 'friday', '10')
    expect(dirtyItems(saved, d)).toEqual([])
    expect(changedRows(saved, d).map((r) => r.outletId)).toEqual(['b'])
  })
  it('a changed exception is a change; the same exceptions are not', () => {
    const withOv = [row({ target: { ...plan, overrides: { '2026-10-09': 30 } } })]
    expect(changedRows(withOv, toDraft(withOv))).toEqual([])
    const d = withOverrides(toDraft(withOv), 'a', { '2026-10-09': 31 })
    expect(dirtyItems(withOv, d)[0].target?.overrides).toEqual({ '2026-10-09': 31 })
  })
})

describe('fillFromPrevious', () => {
  const previous = [row({ target: { ...plan, overrides: { '2026-09-09': 30 } } }), row({ outletId: 'b', outletName: 'Outlet B' }), unsetRow('c')]
  it('fills only rows with all four empty, with the four numbers and never the exceptions', () => {
    const current = [row({ outletId: 'a', target: { ...plan, monThu: 99 } }), unsetRow('b'), unsetRow('c'), unsetRow('d')]
    const r = fillFromPrevious(toDraft(current), previous)
    expect(r.filled).toBe(1)
    expect(r.draft[0].values.monThu).toBe('99')
    expect(r.draft[1].values).toEqual({ monThu: '12', friday: '15', saturday: '20', sunday: '18' })
    expect(r.draft[1].overrides).toEqual({})
    expect(r.draft[2].values.monThu).toBe('')
    expect(r.draft[3].values.monThu).toBe('')
  })
  it('does not change the input and reports zero when nothing can be filled', () => {
    const d = toDraft([row()])
    const r = fillFromPrevious(d, previous)
    expect(r.filled).toBe(0)
    expect(r.draft).toEqual(d)
  })
})

describe('totals and labels', () => {
  it('computes the full week and the month from the draft, null while the row is incomplete', () => {
    expect(rowTotals(toDraft([row()])[0], M)).toEqual({ week: 101, month: 451 })
    expect(rowTotals(withOverrides(toDraft([row()]), 'a', { '2026-10-09': 30 })[0], M)).toEqual({ week: 101, month: 466 })
    expect(rowTotals(toDraft([unsetRow()])[0], M)).toBeNull()
  })
  it('shows the normal target of a day, ignoring its exception', () => {
    const d = withOverrides(toDraft([row()]), 'a', { '2026-10-09': 30 })[0]
    expect(baseTarget(d, '2026-10-09')).toBe(15)
    expect(baseTarget(toDraft([unsetRow()])[0], '2026-10-09')).toBeNull()
  })
  it('labels a date as weekday, day and month', () => {
    expect(overrideDateLabel('2026-12-25')).toBe('Jum, 25 Desember')
  })
})

describe('lastEditText', () => {
  it('names the latest saver and time, and is null when nothing was ever saved', () => {
    const rows = [row({ updatedAt: '2026-12-10T08:00:00Z', updatedByName: 'Dewi' }), row({ outletId: 'z', updatedAt: '2026-12-12T07:05:00Z', updatedByName: 'Budi' }), unsetRow()]
    expect(lastEditText(rows)).toMatch(/^Terakhir diubah oleh Budi, 12 Des 2026/)
    expect(lastEditText([unsetRow()])).toBeNull()
    expect(lastEditText([row({ updatedAt: '2026-12-10T08:00:00Z' })])).toMatch(/^Terakhir diubah 10 Des 2026/)
  })
})
