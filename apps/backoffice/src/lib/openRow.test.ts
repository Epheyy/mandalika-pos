import { describe, expect, it } from 'vitest'
import { openedFor, resolveOpenRow } from './openRow'

const row = (id: string, version: number) => ({ id, version })

describe('resolveOpenRow', () => {
  it('shows nothing when nothing is open', () => {
    expect(resolveOpenRow([row('a', 1)], null)).toEqual({ row: null, stale: false })
  })
  it('shows the fresh row, not the copy that was opened, when the list still has it', () => {
    const fresh = row('a', 2)
    expect(resolveOpenRow([row('b', 1), fresh], row('a', 1))).toEqual({ row: fresh, stale: false })
  })
  it('keeps the last known row, marked stale, when a reload moved it off the page', () => {
    const opened = row('a', 1)
    expect(resolveOpenRow([row('b', 1)], opened)).toEqual({ row: opened, stale: true })
    expect(resolveOpenRow([], opened)).toEqual({ row: opened, stale: true })
  })
})

describe('openedFor', () => {
  it('keeps the opened row while the filters are the same, whatever the page', () => {
    const opened = { row: row('a', 1), scope: 'status=completed' }
    expect(openedFor(opened, 'status=completed')).toBe(opened.row)
  })
  it('drops it when the filters changed', () => {
    expect(openedFor({ row: row('a', 1), scope: 'status=completed' }, 'status=refunded')).toBeNull()
  })
  it('is empty when nothing is open', () => {
    expect(openedFor(null, 'x')).toBeNull()
  })
})
