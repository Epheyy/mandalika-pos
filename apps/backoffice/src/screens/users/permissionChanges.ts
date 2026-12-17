import type { User } from '@mandalika/api'
import { ALLOWED_ROLES } from '../../lib/sessionRefresh'
import { PERMS } from './PermissionPicker'
import { coverageFromUser, coveragePayload, type CoverageValue } from './coverage'
import type { Role } from './roles'

export interface PermissionChanges {
  removed: string[]
  added: string[]
  /** Names of outlets the account stops covering. */
  outlets?: string[]
  /** Leaving Semua Outlet. */
  allOutlets?: boolean
  /** An admin becoming another role. */
  demoted?: boolean
  backoffice?: boolean
}

/** What replacing `current` with `next` takes away and adds, each in the order it was given. */
export function permissionChanges(current: readonly string[], next: readonly string[]): PermissionChanges {
  const had = new Set(current)
  const will = new Set(next)
  return { removed: current.filter(p => !will.has(p)), added: next.filter(p => !had.has(p)) }
}

/** The name the permission picker shows; an unknown key stays as it is. */
export const permissionLabel = (permission: string) => PERMS[permission]?.label ?? permission

export const permissionList = (permissions: readonly string[]) => permissions.map(permissionLabel).join(', ')

/** The sentence of the save confirmation when a preset removes permissions. */
export const removalConsequence = (removed: readonly string[]) =>
  `Izin berikut akan dihapus dari akun ini: ${permissionList(removed)}.`

export interface AccessLoss {
  demoted: boolean
  /** Admin or manager becoming a cashier: that role cannot sign in to the Backoffice. */
  backoffice: boolean
  removed: string[]
  outlets: string[]
  allOutlets: boolean
  any: boolean
}

/** The covered outlets in effect for a role and a form value: everything, or a list of outlet ids. */
function effectiveOutlets(role: Role, v: CoverageValue): { all: boolean; ids: string[] } {
  const wire = coveragePayload(role, v)
  return role === 'admin' || wire.allOutlets ? { all: true, ids: [] } : { all: false, ids: wire.outletIds }
}

/**
 * Everything saving an edit would take away from an existing account, against its latest saved row: permissions it
 * holds now and will not hold, outlets it covers now and will not cover, Semua Outlet, and an admin becoming
 * another role (an admin stores no permission list, so that loss cannot be seen in the permissions).
 */
export function accessLoss(
  current: Pick<User, 'role' | 'permissions' | 'outletId' | 'outletIds' | 'allOutlets'>,
  next: { role: Role; permissions: readonly string[]; coverage: CoverageValue },
  outletName: (id: string) => string,
): AccessLoss {
  const demoted = current.role === 'admin' && next.role !== 'admin'
  const backoffice = ALLOWED_ROLES.has(current.role) && !ALLOWED_ROLES.has(next.role)
  const removed = next.role === 'admin' ? [] : permissionChanges(current.permissions ?? [], next.permissions).removed
  const before = effectiveOutlets(current.role as Role, coverageFromUser(current))
  const after = effectiveOutlets(next.role, next.coverage)
  const allOutlets = before.all && !after.all
  const outlets = before.all || after.all ? [] : before.ids.filter(id => !after.ids.includes(id)).map(outletName)
  return { demoted, backoffice, removed, outlets, allOutlets, any: demoted || backoffice || removed.length > 0 || outlets.length > 0 || allOutlets }
}

/** The sentence(s) of the one save confirmation. */
export function lossConsequence(loss: AccessLoss): string {
  const parts: string[] = []
  if (loss.demoted) parts.push('Akun ini kehilangan akses penuh sebagai Admin.')
  if (loss.backoffice) parts.push('Akun ini tidak bisa lagi masuk ke Backoffice.')
  if (loss.removed.length > 0) parts.push(removalConsequence(loss.removed))
  if (loss.allOutlets) parts.push('Akun ini tidak lagi mencakup Semua Outlet.')
  if (loss.outlets.length > 0) parts.push(`Akun ini tidak lagi mencakup outlet: ${loss.outlets.join(', ')}.`)
  return parts.join(' ')
}
