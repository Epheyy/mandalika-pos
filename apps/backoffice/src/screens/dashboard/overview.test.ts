import type { User } from '@mandalika/api'
import { describe, expect, it } from 'vitest'
import { ACCESS_PROFILES } from '../users/accessProfiles'
import { overview } from './overview'

const now = new Date(2026, 11, 16, 12)
const account = (id: string) => {
  const profile = ACCESS_PROFILES.find(p => p.id === id)!
  return { role: profile.role, permissions: [...profile.permissions], outletId: 'A', outletIds: ['A'] } as User
}

describe('Dashboard shortcuts', () => {
  it('shows current work queues for an admin, independent of sales dates', () => {
    const model = overview(account('admin'), '30d', now)
    expect(model.actions.map(a => a.key)).toEqual(['approvals', 'syncReview', 'oversell', 'erpOutbox'])
    expect(model.actions.every(a => !a.to.includes('?'))).toBe(true)
  })

  it('prioritises cashiers and team access for an assigned supervisor', () => {
    const model = overview(account('spv'), '7d', now)
    expect(model.supervisor).toBe(true)
    expect(model.actions.map(a => a.key)).toEqual(['salesStaff', 'sales', 'shifts', 'loginHistory'])
    expect(model.actions[1].to).toContain('#/laporan/performa-sales?dari=2026-12-10&sampai=2026-12-16')
  })

  it('carries dates and the previous-period comparison to analysis reports', () => {
    const model = overview(account('analyst'), 'today', now)
    expect(model.analyst).toBe(true)
    expect(model.actions.map(a => a.key)).toEqual(['compare', 'peak', 'refund', 'export'])
    expect(model.actions[0].to).toContain('pb=sebelumnya')
    expect(model.actions.every(a => a.to.includes('dari=2026-12-16') && a.to.includes('sampai=2026-12-16'))).toBe(true)
    const all = overview(account('analyst'), 'all', now)
    expect(all.actions[0].to).toBe('#/laporan/bandingkan-periode')
    expect(all.actions[1].to).toBe('#/laporan/jam-ramai')
    expect(all.actions[3].to).toContain('dari=semua&sampai=semua')
  })

  it('gives an account saved with the old five-permission SPV set the same supervisor layout', () => {
    const old = { ...account('spv'), permissions: ['view_dashboard', 'view_transactions', 'view_reports', 'manage_sales_staff', 'view_login_history'] }
    expect(overview(old, '7d', now).supervisor).toBe(true)
    expect(overview(old, '7d', now).actions.map(a => a.key)).toEqual(['salesStaff', 'sales', 'shifts', 'loginHistory'])
  })

  it('opens Performa Sales on its own default range when the period is Semua, as compare and peak do', () => {
    const model = overview(account('spv'), 'all', now)
    const sales = model.actions.find(a => a.key === 'sales')!
    expect(sales.to).toBe('#/laporan/performa-sales')
    expect(model.actions.find(a => a.key === 'shifts')!.to).toContain('dari=semua&sampai=semua')
  })

  it('filters custom grants by route and report tab, and grants nothing to POS cashiers', () => {
    const custom = { ...account('spv'), permissions: ['view_dashboard', 'view_transactions', 'view_login_history'] }
    const model = overview(custom, '7d', now)
    expect(model.supervisor).toBe(false)
    expect(model.actions.map(a => a.key)).toEqual(['loginHistory'])
    expect(overview(account('sales'), '7d', now).actions).toEqual([])
    expect(overview(null, '7d', now).actions).toEqual([])
  })
})
