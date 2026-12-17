import { useState } from 'react'

/**
 * A list reloads on a timer, so the row a person opened can move to another page or drop out of the filter while a
 * form for it is open. "Not in this answer" means unknown, not gone: show the fresh row when the list has it,
 * otherwise the last known copy (`stale`), and let the person finish or close it.
 */
export function resolveOpenRow<T extends { id: string }>(rows: readonly T[], opened: T | null): { row: T | null; stale: boolean } {
  if (!opened) return { row: null, stale: false }
  const fresh = rows.find(r => r.id === opened.id)
  return fresh ? { row: fresh, stale: false } : { row: opened, stale: true }
}

/** The row opened under `scope` (a signature of the filters), or none once the filters are not the same any more. */
export function openedFor<T>(opened: { row: T; scope: string } | null, scope: string): T | null {
  return opened && opened.scope === scope ? opened.row : null
}

/**
 * `resolveOpenRow` with the opened row kept in state; the state follows the freshest copy the list has shown.
 * `scope` is the filter signature: a different filter closes the row, a different page does not.
 */
export function useOpenRow<T extends { id: string }>(rows: readonly T[], scope = '') {
  const [opened, setOpened] = useState<{ row: T; scope: string } | null>(null)
  const current = openedFor(opened, scope)
  const { row, stale } = resolveOpenRow(rows, current)
  if (opened && !current) setOpened(null)
  else if (row && row !== current) setOpened({ row, scope })
  return { row, stale, open: (r: T) => setOpened({ row: r, scope }), close: () => setOpened(null) }
}
