import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { User } from '@mandalika/api'
import { ROUTES } from '../../lib/router/routes'
import { ACCESS_PROFILES, applyProfile, layoutProfileId, matchingProfile, profileMenus } from './accessProfiles'
import { permissionChanges } from './permissionChanges'
import { coverageError, coveragePayload, toggleOutlet, type CoverageValue } from './coverage'
import { OutletCoverageField } from './OutletCoverageField'
import { ProfilePicker } from './ProfilePicker'

const profile = (id: string) => ACCESS_PROFILES.find(p => p.id === id)!
const menus = (id: string) => profileMenus(profile(id)).map(r => r.id)
const all: CoverageValue = { mode: 'all', homeId: '', outletIds: [] }

describe('backoffice access profiles', () => {
  it('derives each menu and the report tabs from real routes', () => {
    expect(menus('sales')).toEqual([])
    expect(menus('spv')).toEqual(['dashboard', 'reports', 'customers', 'warehouses', 'approvals', 'requisitions', 'storeReturns', 'salesStaff', 'loginHistory'])
    // Stock count opens only the Opname tab of Inventori; the other Inventori tabs need manage_inventory.
    expect(profileMenus(profile('spv')).find(r => r.id === 'warehouses')?.tabs).toEqual(['Opname'])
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
    expect(matchingProfile({ ...user, permissions: [...user.permissions, 'manage_products'] })).toBeUndefined()
  })

  it('gives Manager Area (SPV) ten permissions: reporting, team, customers, refund, void, stock count and stock request', () => {
    expect([...profile('spv').permissions].sort()).toEqual([
      'manage_customers', 'manage_sales_staff', 'manage_stock_count', 'process_refund', 'request_stock', 'view_dashboard',
      'view_login_history', 'view_reports', 'view_transactions', 'void_any',
    ])
    expect(profile('sales').permissions).toEqual(['void_own_shift'])
    expect(profile('analyst').permissions).toEqual(['view_dashboard', 'view_transactions', 'view_reports'])
    expect(profile('admin').permissions).toEqual([])
  })

  describe('an account saved with the old five-permission SPV set', () => {
    const OLD = ['view_dashboard', 'view_transactions', 'view_reports', 'manage_sales_staff', 'view_login_history']
    const manager = (permissions: string[]) =>
      ({ role: 'manager', outletId: 'A', outletIds: ['A'], allOutlets: false, permissions }) as unknown as User
    it('is not recognised as SPV, so it opens as Atur manual with its real permissions', () => {
      expect(matchingProfile(manager(OLD))).toBeUndefined()
      expect(matchingProfile(manager(profile('spv').permissions as string[]))?.id).toBe('spv')
    })
    it('keeps the SPV Ringkasan layout, like an account with the new set', () => {
      expect(layoutProfileId(manager(OLD))).toBe('spv')
      // The nine-permission set the preset had before it also got customers.
      const NINE = [...OLD, 'process_refund', 'void_any', 'manage_stock_count', 'request_stock']
      expect(matchingProfile(manager(NINE))).toBeUndefined()
      expect(layoutProfileId(manager(NINE))).toBe('spv')
      expect(layoutProfileId(manager([...NINE, 'manage_products']))).toBeUndefined()
      expect(layoutProfileId(manager(profile('spv').permissions as string[]))).toBe('spv')
      expect(layoutProfileId(manager([...OLD, 'manage_products']))).toBeUndefined()
      expect(layoutProfileId({ ...manager(OLD), outletIds: [], outletId: null } as unknown as User)).toBeUndefined()
    })
    it('gets nothing added by opening the edit form: only picking the preset lists the four new rights', () => {
      expect(permissionChanges(OLD, profile('spv').permissions)).toEqual({
        removed: [], added: ['manage_customers', 'process_refund', 'void_any', 'manage_stock_count', 'request_stock'],
      })
    })
  })

  it('removes nothing from a manager who already manages customers and requests stock, as the live managers do', () => {
    const live = ['view_dashboard', 'view_transactions', 'view_reports', 'manage_sales_staff', 'view_login_history', 'request_stock', 'manage_customers']
    expect(permissionChanges(live, profile('spv').permissions)).toEqual({
      removed: [], added: ['process_refund', 'void_any', 'manage_stock_count'],
    })
  })

  it('keeps Sales on one outlet and drops prior manager grants', () => {
    const result = applyProfile(profile('sales'), 'manager', { mode: 'specific', homeId: 'A', outletIds: ['A','B'] })
    expect(result.role).toBe('cashier')
    expect(result.permissions).toEqual(['void_own_shift'])
    expect(coveragePayload(result.role, result.coverage).outletIds).toEqual(['A'])
  })

  it('shows the allowed backoffice menu list for a scoped manager', () => {
    const form = renderToStaticMarkup(<ProfilePicker profile={profile('spv')} onChange={() => {}} />)
    expect(form.match(/<li /g)).toHaveLength(9)
    for (const menu of ['Pelanggan', 'Inventori', 'Persetujuan Stok', 'Permintaan Barang', 'Retur ke Gudang']) expect(form).toContain(menu)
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
