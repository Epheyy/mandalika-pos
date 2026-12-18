import type { User } from '@mandalika/api'
import { canSeeTab, visibleRoutes } from '../../lib/router/routes'
import { ALLOWED_ROLES } from '../../lib/sessionRefresh'
import { coverageForRole, coverageFromUser, coverageError, EMPTY_COVERAGE, type CoverageValue } from './coverage'
import type { Role } from './roles'

export interface AccessProfile {
  id: string
  label: string
  role: Role
  permissions: readonly string[]
  scope: string
  note: string
}

const reporting = ['view_dashboard', 'view_transactions', 'view_reports']
const SPV_BASE = [...reporting, 'manage_sales_staff', 'view_login_history']
const SPV_STOCK_AND_SALES = ['process_refund', 'void_any', 'manage_stock_count', 'request_stock']
/** Earlier Manager Area (SPV) sets: the first five, then nine before customers were added. */
const LEGACY_SPV_PERMISSIONS: readonly (readonly string[])[] = [SPV_BASE, [...SPV_BASE, ...SPV_STOCK_AND_SALES]]

// These shortcuts fill the server's existing fields. No extra role or implicit grant is persisted.
export const ACCESS_PROFILES: readonly AccessProfile[] = [
  {
    id: 'sales', label: 'Sales', role: 'cashier', permissions: ['void_own_shift'],
    scope: 'Satu outlet', note: 'Kasir dapat membatalkan transaksi pada shift sendiri.',
  },
  {
    id: 'spv', label: 'Manager Area (SPV)', role: 'manager',
    permissions: [...SPV_BASE, 'manage_customers', ...SPV_STOCK_AND_SALES],
    scope: 'Outlet penugasan', note: 'Pilih satu atau beberapa outlet dan tetapkan outlet utama.',
  },
  {
    id: 'admin', label: 'Admin', role: 'admin', permissions: [],
    scope: 'Semua outlet', note: 'Admin memiliki akses penuh, termasuk mengatur akses pengguna.',
  },
  {
    id: 'analyst', label: 'Data Analyst', role: 'manager', permissions: reporting,
    scope: 'Outlet penugasan', note: 'Akun manajer ini tetap dapat masuk ke POS. Profil hanya membatasi menu backoffice.',
  },
]

export function applyProfile(profile: AccessProfile, role: Role, coverage: CoverageValue, adminHome = '') {
  const next = coverageForRole(role, profile.role, coverage, adminHome)
  return {
    profile,
    role: profile.role,
    permissions: [...profile.permissions],
    // Never inherit manager-wide access from an existing account when applying a scoped profile.
    coverage: profile.role === 'manager' && next.mode !== 'specific' ? EMPTY_COVERAGE : next,
  }
}

export function profileMenus(profile: AccessProfile) {
  if (!ALLOWED_ROLES.has(profile.role)) return []
  const user = { role: profile.role, permissions: [...profile.permissions] }
  return visibleRoutes(user).map(route => ({
    id: route.id, label: route.label,
    tabs: (route.tabs ?? []).filter(tab => canSeeTab(tab, user)).map(tab => tab.label),
  }))
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const granted = new Set(a)
  return granted.size === b.length && b.every(p => granted.has(p))
}

// The API stores role, grants and coverage. Describe matching access without assuming which shortcut was used.
// Exact sets: an account saved with an older SPV set is not recognised here, so the form opens it as "Atur manual"
// with its real permissions.
export function matchingProfile(user: User) {
  const coverage = coverageFromUser(user)
  return ACCESS_PROFILES.find(profile => {
    if (user.role !== profile.role) return false
    if (user.role === 'admin') return true
    if (coverage.mode !== 'specific' || coverageError(profile.role, coverage)) return false
    return sameSet(user.permissions, profile.permissions)
  })
}

/**
 * Which profile's Ringkasan layout an account gets: its matching profile, or SPV for an account still saved with the
 * earlier SPV sets (five, then nine permissions). Only the layout follows this; the Pengguna form and list still use `matchingProfile`.
 */
export function layoutProfileId(user: User): AccessProfile['id'] | undefined {
  const match = matchingProfile(user)
  if (match) return match.id
  const coverage = coverageFromUser(user)
  const legacySpv = user.role === 'manager' && coverage.mode === 'specific' && !coverageError('manager', coverage) &&
    LEGACY_SPV_PERMISSIONS.some(set => sameSet(user.permissions, set))
  return legacySpv ? 'spv' : undefined
}
