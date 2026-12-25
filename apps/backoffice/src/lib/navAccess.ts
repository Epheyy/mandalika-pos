import type { User } from '@mandalika/api'
import { outletCoverageOf } from './outletCoverage'
/** Whether a signed-in user sees a backoffice nav tab. Pure so it can be tested (A37: Log Error is admin-only). */
export interface NavUser {
  role: string
  outletId?: string | null
  outletIds?: string[]
  allOutlets?: boolean
  permissions?: string[]
}

/** The server lets the admin and an All manager edit any outlet; anyone else only the outlets they cover (PUT /outlets/{id}). */
export function canEditOutlet(user: NavUser | null, outletId: string): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  const cov = outletCoverageOf({ ...user, role: user.role as User['role'], outletId: user.outletId ?? null })
  if (cov.allOutlets) return true
  const id = outletId.toLowerCase()
  return cov.outletIds.some((o) => o.toLowerCase() === id)
}

export function canSeeNav(id: string, perm: string, user: NavUser | null): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  // Admin-only: no permission grants these (the server enforces admin-only anyway; /users and /custom-roles are admin-only).
  if (id === 'errors' || id === 'crossLookups' || id === 'erpOutbox' || id === 'users') return false
  const perms = user.permissions || []
  if (id === 'warehouses' || id === 'approvals') return perms.includes('manage_inventory') || perms.includes('manage_stock_count')
  if (id === 'requisitions' || id === 'storeReturns') return perms.includes('request_stock') || perms.includes('manage_inventory')
  if (id === 'reports') return perms.includes('view_reports') || perms.includes('view_transactions')
  return perms.includes(perm)
}

/** Whether the Backoffice offers the void actions (the server enforces `void_any`; the UI only hides). */
export function canVoidAny(user: NavUser | null): boolean {
  if (!user) return false
  return user.role === 'admin' || (user.permissions ?? []).includes('void_any')
}

/** Mirrors the server's catalogue-write rule (auth.CatalogueWide): the admin, or a manager covering all outlets. Everyone else sees the catalogue view-only. */
export function canEditCatalogue(user: NavUser | null): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  return user.role === 'manager' && user.allOutlets === true
}

/** Bundle prices and price groups: admin only (the server enforces the same). */
export function canEditBundles(user: NavUser | null): boolean {
  return user?.role === 'admin'
}

/** Deleting a customer blanks their personal data: admin only (the server enforces the same). */
export function canDeleteCustomer(user: NavUser | null): boolean {
  return user?.role === 'admin'
}

/** Login-history retention (Pengaturan > Operasional): admin only, as the server enforces. */
export function canEditLoginHistory(user: NavUser | null): boolean {
  return user?.role === 'admin'
}

/** Retur masuk (warehouse check-in of store returns): the admin, or a manager covering all outlets who also holds manage_inventory (the check-in route needs it). The server re-reads this from the DB. */
export function canCheckInReturns(user: NavUser | null): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  return user.role === 'manager' && user.allOutlets === true && (user.permissions ?? []).includes('manage_inventory')
}

/** Opname > Bahan reads the ingredient stock, which needs manage_inventory; stock count alone is not enough. */
export function opnameIngredientsOffered(recipesEnabled: boolean, canInventory: boolean): boolean {
  return recipesEnabled && canInventory
}

/** A count of a warehouse is for inventory managers (the server refuses it otherwise); stock count alone covers outlets only. */
export function canCountWarehouse(user: NavUser | null): boolean {
  if (!user) return false
  return user.role === 'admin' || (user.permissions ?? []).includes('manage_inventory')
}
