import { describe, expect, it } from 'vitest'
import type { User } from '@mandalika/api'
import { accessLoss, lossConsequence } from './permissionChanges'
import type { CoverageValue } from './coverage'

const name = (id: string) => ({ A: 'Outlet A', B: 'Outlet B', C: 'Outlet C' })[id] ?? id
const user = (o: Partial<User>) => ({ role: 'manager', outletId: 'A', outletIds: ['A', 'B'], allOutlets: false, permissions: [], ...o }) as User
const spec = (homeId: string, ids: string[]): CoverageValue => ({ mode: 'specific', homeId, outletIds: ids })

describe('accessLoss', () => {
  it('counts becoming a cashier as a loss: a cashier cannot sign in to the Backoffice', () => {
    const loss = accessLoss(user({ outletIds: ['A'], permissions: ['void_own_shift'] }), { role: 'cashier', permissions: ['void_own_shift'], coverage: spec('A', ['A']) }, name)
    expect(loss.backoffice).toBe(true)
    expect(loss.any).toBe(true)
    expect(lossConsequence(loss)).toContain('tidak bisa lagi masuk ke Backoffice')
  })
  it('does not count a cashier who stays a cashier', () => {
    const loss = accessLoss(user({ role: 'cashier', outletIds: ['A'], permissions: [] }), { role: 'cashier', permissions: [], coverage: spec('A', ['A']) }, name)
    expect(loss.any).toBe(false)
  })
  it('is nothing when only things are added', () => {
    const loss = accessLoss(user({ permissions: ['view_reports'] }), { role: 'manager', permissions: ['view_reports', 'void_any'], coverage: spec('A', ['A', 'B']) }, name)
    expect(loss.any).toBe(false)
  })
  it('lists permissions that are no longer held, whatever made them go (unticked box, template, preset, role change)', () => {
    const loss = accessLoss(user({ permissions: ['view_reports', 'process_refund'] }), { role: 'manager', permissions: ['view_reports'], coverage: spec('A', ['A', 'B']) }, name)
    expect(loss.removed).toEqual(['process_refund'])
    expect(loss.any).toBe(true)
  })
  it('lists outlets that will be removed (SPV with two outlets to Sales with one)', () => {
    const loss = accessLoss(user({ permissions: ['void_own_shift'] }), { role: 'cashier', permissions: ['void_own_shift'], coverage: { mode: 'specific', homeId: 'A', outletIds: ['A'] } }, name)
    expect(loss.outlets).toEqual(['Outlet B'])
    expect(loss.any).toBe(true)
  })
  it('counts leaving Semua Outlet as a loss', () => {
    const loss = accessLoss(user({ allOutlets: true, outletIds: [] }), { role: 'manager', permissions: [], coverage: spec('A', ['A']) }, name)
    expect(loss.allOutlets).toBe(true)
  })
  it('always counts demoting an admin: an admin stores no permissions, so the loss would not show otherwise', () => {
    const loss = accessLoss(user({ role: 'admin', permissions: [], outletIds: [], outletId: null }), { role: 'manager', permissions: ['view_reports'], coverage: spec('A', ['A']) }, name)
    expect(loss.demoted).toBe(true)
    expect(loss.any).toBe(true)
    expect(lossConsequence(loss)).toContain('akses penuh')
  })
  it('does not count promoting someone to admin', () => {
    const loss = accessLoss(user({ permissions: ['view_reports'] }), { role: 'admin', permissions: [], coverage: { mode: 'all', homeId: '', outletIds: [] } }, name)
    expect(loss.any).toBe(false)
  })
})

describe('lossConsequence', () => {
  it('lists everything in one text', () => {
    const loss = accessLoss(user({ permissions: ['process_refund'] }), { role: 'cashier', permissions: [], coverage: { mode: 'specific', homeId: 'A', outletIds: ['A'] } }, name)
    const text = lossConsequence(loss)
    expect(text).toContain('Proses Refund')
    expect(text).toContain('Outlet B')
  })
})
