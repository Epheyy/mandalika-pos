import type { BundleOutletGroup } from '@mandalika/api'
import type { GroupColumn } from './bundleGroupsForm'

/** Outlets matching the search text and the group filter, in the server's order. Uses the form's current group, not the server's. */
export function filterOutletRows(
  outlets: BundleOutletGroup[],
  outletGroups: Record<string, string>,
  q: string,
  groupId: string | null,
): BundleOutletGroup[] {
  const needle = q.trim().toLowerCase()
  return outlets.filter((o) => {
    if (groupId !== null && outletGroups[o.outletId] !== groupId) return false
    return needle === '' || o.name.toLowerCase().includes(needle) || o.code.toLowerCase().includes(needle)
  })
}

/** Outlets per group id, from the form's current assignments. */
export function groupOutletCounts(outletGroups: Record<string, string>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const groupId of Object.values(outletGroups)) counts[groupId] = (counts[groupId] ?? 0) + 1
  return counts
}

/** Why a group cannot be deleted, or null when it can. */
export function deleteBlockReason(group: GroupColumn, outletCount: number): string | null {
  if (group.isDefault) return 'Kelompok default tidak bisa dihapus'
  if (outletCount > 0) return `Pindahkan ${outletCount} outlet dulu`
  return null
}
