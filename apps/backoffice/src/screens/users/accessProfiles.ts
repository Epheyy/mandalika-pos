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

// These shortcuts fill the server's existing fields. No extra role or implicit grant is persisted.
export const ACCESS_PROFILES: readonly AccessProfile[] = [
  {
    id: 'sales', label: 'Sales', role: 'cashier', permissions: ['void_own_shift'],
    scope: 'Satu outlet', note: 'Kasir dapat membatalkan transaksi pada shift sendiri.',
  },
  {
    id: 'spv', label: 'Manager Area (SPV)', role: 'manager',
    permissions: [...reporting, 'manage_sales_staff', 'view_login_history'],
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

// The API stores role, grants and coverage. Describe matching access without assuming which shortcut was used.
export function matchingProfile(user: User) {
  const coverage = coverageFromUser(user)
  return ACCESS_PROFILES.find(profile => {
    if (user.role !== profile.role) return false
    if (user.role === 'admin') return true
    if (coverage.mode !== 'specific' || coverageError(profile.role, coverage)) return false
    const granted = new Set(user.permissions)
    return granted.size === profile.permissions.length && profile.permissions.every(p => granted.has(p))
  })
}
