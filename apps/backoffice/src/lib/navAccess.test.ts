import { describe, expect, it } from 'vitest'
import { canCheckInReturns, canDeleteCustomer, canEditCatalogue, canEditOutlet, canSeeNav, canVoidAny, opnameIngredientsOffered } from './navAccess'

describe('canVoidAny', () => {
  it('lets the admin and a user holding void_any void; nobody else', () => {
    expect(canVoidAny({ role: 'admin', permissions: [] })).toBe(true)
    expect(canVoidAny({ role: 'manager', permissions: ['void_any'] })).toBe(true)
    expect(canVoidAny({ role: 'manager', permissions: ['void_own_shift', 'view_reports'] })).toBe(false)
    expect(canVoidAny({ role: 'cashier' })).toBe(false)
    expect(canVoidAny(null)).toBe(false)
  })
})

describe('canSeeNav', () => {
  it('canSeeNav shows the Log Error tab only for the admin role, even when a non-admin carries view_error_logs', () => {
    expect(canSeeNav('errors', 'view_error_logs', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('errors', 'view_error_logs', { role: 'manager', permissions: ['view_reports', 'manage_users', 'view_error_logs'] })).toBe(false)
    expect(canSeeNav('errors', 'view_error_logs', { role: 'cashier', permissions: [] })).toBe(false)
    expect(canSeeNav('errors', 'view_error_logs', null)).toBe(false)
    expect(canSeeNav('crossLookups', 'view_error_logs', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('crossLookups', 'view_error_logs', { role: 'manager', permissions: ['view_error_logs'] })).toBe(false)
  })

  it('shows Integrasi ERP only for the admin role', () => {
    expect(canSeeNav('erpOutbox', 'manage_erp_integration', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('erpOutbox', 'manage_erp_integration', { role: 'manager', permissions: ['manage_erp_integration'] })).toBe(false)
    expect(canSeeNav('erpOutbox', 'manage_erp_integration', null)).toBe(false)
  })

  it('shows Pengguna only for the admin role, even when a manager carries manage_users', () => {
    expect(canSeeNav('users', 'manage_users', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('users', 'manage_users', { role: 'manager', permissions: ['manage_users'] })).toBe(false)
    expect(canSeeNav('users', 'manage_users', null)).toBe(false)
  })

  it('shows Tim Sales to a manager only with manage_sales_staff', () => {
    expect(canSeeNav('salesStaff', 'manage_sales_staff', { role: 'manager', permissions: ['manage_sales_staff'] })).toBe(true)
    expect(canSeeNav('salesStaff', 'manage_sales_staff', { role: 'manager', permissions: ['view_reports'] })).toBe(false)
  })

  it('shows Riwayat Login to the admin and to a manager only with view_login_history', () => {
    expect(canSeeNav('loginHistory', 'view_login_history', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('loginHistory', 'view_login_history', { role: 'manager', permissions: ['view_login_history'] })).toBe(true)
    expect(canSeeNav('loginHistory', 'view_login_history', { role: 'manager', permissions: ['view_reports'] })).toBe(false)
    expect(canSeeNav('loginHistory', 'view_login_history', null)).toBe(false)
  })

  it('lets only the admin, or the outlet owner, edit an outlet', () => {
    expect(canEditOutlet({ role: 'admin', outletId: null }, 'o-b')).toBe(true)
    expect(canEditOutlet({ role: 'admin', outletId: 'o-a' }, 'o-b')).toBe(true)
    expect(canEditOutlet({ role: 'manager', outletId: 'O-A' }, 'o-a')).toBe(true)
    expect(canEditOutlet({ role: 'manager', outletId: 'o-a' }, 'o-b')).toBe(false)
    expect(canEditOutlet({ role: 'manager', outletId: null }, 'o-a')).toBe(false)
    expect(canEditOutlet(null, 'o-a')).toBe(false)
    expect(canEditOutlet({ role: 'cashier', outletId: 'o-a' }, 'o-a')).toBe(true)
    expect(canEditOutlet({ role: 'cashier', outletId: 'o-a' }, 'o-b')).toBe(false)
  })

  it('lets a covered manager edit any covered outlet and an All manager any outlet', () => {
    const covered = { role: 'manager', outletId: 'o-a', outletIds: ['o-a', 'o-b'], allOutlets: false }
    expect(canEditOutlet(covered, 'o-b')).toBe(true)
    expect(canEditOutlet(covered, 'O-B')).toBe(true)
    expect(canEditOutlet(covered, 'o-c')).toBe(false)
    const all = { role: 'manager', outletId: null, outletIds: [], allOutlets: true }
    expect(canEditOutlet(all, 'o-c')).toBe(true)
  })

  it('keeps the existing alternate permissions for Inventori and Laporan', () => {
    expect(canSeeNav('warehouses', 'manage_inventory', { role: 'manager', permissions: ['manage_stock_count'] })).toBe(true)
    expect(canSeeNav('approvals', 'manage_inventory', { role: 'manager', permissions: ['manage_stock_count'] })).toBe(true)
    expect(canSeeNav('approvals', 'manage_inventory', { role: 'manager', permissions: [] })).toBe(false)
    expect(canSeeNav('reports', 'view_reports', { role: 'manager', permissions: ['view_transactions'] })).toBe(true)
    expect(canSeeNav('products', 'manage_products', { role: 'manager', permissions: [] })).toBe(false)
  })

  it('shows Permintaan Barang to outlet requesters and the warehouse, not to others', () => {
    expect(canSeeNav('requisitions', 'request_stock', { role: 'cashier', permissions: ['request_stock'] })).toBe(true)
    expect(canSeeNav('requisitions', 'request_stock', { role: 'manager', permissions: ['manage_inventory'] })).toBe(true)
    expect(canSeeNav('requisitions', 'request_stock', { role: 'manager', permissions: ['manage_stock_count'] })).toBe(false)
    expect(canSeeNav('requisitions', 'request_stock', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('requisitions', 'request_stock', null)).toBe(false)
  })
})

describe('canEditCatalogue', () => {
  it('lets the admin and an all-outlets manager edit the catalogue; nobody else', () => {
    expect(canEditCatalogue({ role: 'admin' })).toBe(true)
    expect(canEditCatalogue({ role: 'manager', allOutlets: true })).toBe(true)
    expect(canEditCatalogue({ role: 'manager', outletIds: ['o1', 'o2'] })).toBe(false)
    expect(canEditCatalogue({ role: 'manager' })).toBe(false)
    expect(canEditCatalogue({ role: 'cashier', allOutlets: true })).toBe(false)
    expect(canEditCatalogue(null)).toBe(false)
  })
})

describe('Retur ke Gudang access', () => {
  it('shows the screen to requesters and the warehouse, not to others', () => {
    expect(canSeeNav('storeReturns', 'request_stock', { role: 'cashier', permissions: ['request_stock'] })).toBe(true)
    expect(canSeeNav('storeReturns', 'request_stock', { role: 'manager', permissions: ['manage_inventory'] })).toBe(true)
    expect(canSeeNav('storeReturns', 'request_stock', { role: 'manager', permissions: ['manage_stock_count'] })).toBe(false)
    expect(canSeeNav('storeReturns', 'request_stock', { role: 'admin', permissions: [] })).toBe(true)
    expect(canSeeNav('storeReturns', 'request_stock', null)).toBe(false)
  })
  it('lets only the admin and an All-outlets manager with manage_inventory see Retur masuk', () => {
    expect(canCheckInReturns({ role: 'admin' })).toBe(true)
    expect(canCheckInReturns({ role: 'manager', allOutlets: true, permissions: ['manage_inventory'] })).toBe(true)
    expect(canCheckInReturns({ role: 'manager', allOutlets: true })).toBe(false)
    expect(canCheckInReturns({ role: 'manager', allOutlets: true, permissions: ['request_stock'] })).toBe(false)
    expect(canCheckInReturns({ role: 'manager', allOutlets: false, outletIds: ['o1'] })).toBe(false)
    expect(canCheckInReturns({ role: 'cashier', allOutlets: true })).toBe(false)
    expect(canCheckInReturns(null)).toBe(false)
  })
})

describe('opnameIngredientsOffered', () => {
  it('offers Opname > Bahan only when the recipe module is on and the person may read ingredients (manage_inventory)', () => {
    expect(opnameIngredientsOffered(true, true)).toBe(true)
    expect(opnameIngredientsOffered(true, false)).toBe(false) // a stock-count-only SPV would get an error there
    expect(opnameIngredientsOffered(false, true)).toBe(false)
  })
})

describe('canDeleteCustomer', () => {
  it('is the admin only, even when a manager may read and edit customers', () => {
    expect(canDeleteCustomer({ role: 'admin' })).toBe(true)
    expect(canDeleteCustomer({ role: 'manager', allOutlets: true, permissions: ['manage_customers'] })).toBe(false)
    expect(canDeleteCustomer({ role: 'cashier', permissions: ['manage_customers'] })).toBe(false)
    expect(canDeleteCustomer(null)).toBe(false)
  })
})
