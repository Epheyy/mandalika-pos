import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { User } from '@mandalika/api'
import { ROUTES } from '../../lib/router/routes'
import { ACCESS_PROFILES, applyProfile, matchingProfile, profileMenus } from './accessProfiles'
import { coverageError, coveragePayload, toggleOutlet, type CoverageValue } from './coverage'
import { OutletCoverageField } from './OutletCoverageField'
import { ProfilePicker } from './ProfilePicker'

const profile = (id: string) => ACCESS_PROFILES.find(p => p.id === id)!
const menus = (id: string) => profileMenus(profile(id)).map(r => r.id)
const all: CoverageValue = { mode: 'all', homeId: '', outletIds: [] }

describe('backoffice access profiles', () => {
  it('derives each menu and the report tabs from real routes', () => {
    expect(menus('sales')).toEqual([])
    expect(menus('spv')).toEqual(['dashboard', 'reports', 'salesStaff', 'loginHistory'])
    expect(menus('admin')).toEqual(ROUTES.map(r => r.id))
    expect(menus('analyst')).toEqual(['dashboard', 'reports'])
    const reports = profileMenus(profile('analyst')).find(r => r.id === 'reports')
    expect(reports?.tabs).toContain('Unduh data')
    expect(reports?.tabs).toContain('Transaksi')
  })

  it.each(['spv', 'analyst'])('never carries over all-outlet grants to %s', id => {
    const result = applyProfile(profile(id), 'manager', all)
    expect(result.role).toBe('manager')
    expect(result.coverage.mode).toBe('specific')
    expect(coverageError(result.role, result.coverage)).toBeTruthy()
    const assigned = toggleOutlet(toggleOutlet(result.coverage, 'B'), 'A')
    const wire = coveragePayload(result.role, assigned)
    expect(wire).toEqual({ outletId: 'B', outletIds: ['B', 'A'], allOutlets: false })
    expect(applyProfile(profile(id), 'manager', assigned).coverage).toEqual(assigned)
    const user = { ...wire, role: result.role, permissions: result.permissions } as User
    expect(matchingProfile(user)?.id).toBe(id)
    expect(matchingProfile({ ...user, allOutlets: true })).toBeUndefined()
    expect(matchingProfile({ ...user, permissions: [...user.permissions, 'void_any'] })).toBeUndefined()
  })

  it('keeps Sales on one outlet and drops prior manager grants', () => {
    const result = applyProfile(profile('sales'), 'manager', { mode: 'specific', homeId: 'A', outletIds: ['A','B'] })
    expect(result.role).toBe('cashier')
    expect(result.permissions).toEqual(['void_own_shift'])
    expect(coveragePayload(result.role, result.coverage).outletIds).toEqual(['A'])
  })

  it('shows the allowed backoffice menu list for a scoped manager', () => {
    const form = renderToStaticMarkup(<ProfilePicker profile={profile('spv')} onChange={() => {}} />)
    expect(form.match(/<li /g)).toHaveLength(4)
    expect(form).toContain('Tim Sales')
    expect(form).toContain('Riwayat Login')
    expect(form).not.toContain('Pengaturan')
  })

  it('distinguishes manual editing and preset coverage, and explains POS access', () => {
    const form = renderToStaticMarkup(<ProfilePicker profile={profile('analyst')} onChange={() => {}} />)
    expect(form).toContain('Atur manual')
    expect(form).toContain('tetap dapat masuk ke POS')
    const html = renderToStaticMarkup(<OutletCoverageField specificOnly role="manager" value={applyProfile(profile('spv'), 'manager', all).coverage} onChange={() => {}} outlets={[]} />)
    expect(html).not.toContain('Semua Outlet')
    expect(html).toContain('Pilih minimal satu outlet.')
  })
})
