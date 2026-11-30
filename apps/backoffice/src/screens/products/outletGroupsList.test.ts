import { describe, it, expect } from 'vitest'
import type { BundleOutletGroup } from '@mandalika/api'
import { deleteBlockReason, filterOutletRows, groupOutletCounts } from './outletGroupsList'

const STD = 'g-standar'
const PRE = 'g-premium'

const outlets: BundleOutletGroup[] = [
  { outletId: 'o1', name: 'Mandalika BSD', code: 'BSD', isActive: true, groupId: STD },
  { outletId: 'o2', name: 'Mandalika Aeon Mall', code: 'AEON', isActive: true, groupId: STD },
  { outletId: 'o3', name: 'Mandalika Lama', code: 'LAMA', isActive: false, groupId: STD },
]

describe('filterOutletRows', () => {
  const groups = { o1: STD, o2: STD, o3: STD }

  it('finds an outlet by code or by name, ignoring case', () => {
    expect(filterOutletRows(outlets, groups, 'bsd', null).map((o) => o.outletId)).toEqual(['o1'])
    expect(filterOutletRows(outlets, groups, 'AEON', null).map((o) => o.outletId)).toEqual(['o2'])
    expect(filterOutletRows(outlets, groups, '  aeon mall ', null).map((o) => o.outletId)).toEqual(['o2'])
  })

  it('filters by the form value, not the server value', () => {
    const moved = { ...groups, o2: PRE }
    expect(filterOutletRows(outlets, moved, '', PRE).map((o) => o.outletId)).toEqual(['o2'])
    expect(filterOutletRows(outlets, moved, '', STD).map((o) => o.outletId)).toEqual(['o1', 'o3'])
  })

  it('keeps an inactive outlet listed and the server order', () => {
    expect(filterOutletRows(outlets, groups, '', null).map((o) => o.outletId)).toEqual(['o1', 'o2', 'o3'])
  })
})

describe('groupOutletCounts', () => {
  it('counts the form assignments per group', () => {
    expect(groupOutletCounts({ o1: STD, o2: PRE, o3: PRE })).toEqual({ [STD]: 1, [PRE]: 2 })
  })
})

describe('deleteBlockReason', () => {
  it('blocks the default group', () => {
    expect(deleteBlockReason({ id: STD, name: 'Standar', isDefault: true }, 0)).toBe('Kelompok default tidak bisa dihapus')
  })

  it('asks to move outlets first', () => {
    expect(deleteBlockReason({ id: PRE, name: 'Premium', isDefault: false }, 12)).toBe('Pindahkan 12 outlet dulu')
  })

  it('allows deleting an empty group', () => {
    expect(deleteBlockReason({ id: PRE, name: 'Premium', isDefault: false }, 0)).toBeNull()
  })
})
