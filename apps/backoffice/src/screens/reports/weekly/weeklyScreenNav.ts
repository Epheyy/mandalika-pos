// Leaving a sub-screen of the report (Atur target, Ukuran botol): back to where the user came from when that
// was the report itself, else to the report without the screen key; then focus returns to the page title.
import { buildHash } from '../../../lib/router/hash'
import { backOrNavigate, getRouteLocation } from '../../../lib/router/navigate'
import { routeById } from '../../../lib/router/routes'

const REPORTS_BASE = routeById('reports')?.path ?? 'laporan'
const WEEKLY_SLUG = 'pencapaian-mingguan'

/** Whether a path is the report page itself (the screens live in its query, not its path). */
export const isWeeklyReportPath = (path: readonly string[]): boolean => path[0] === REPORTS_BASE && path[1] === WEEKLY_SLUG

/** The report's hash with the screen key taken out and every other filter kept. */
export function reportHashWithoutScreen(loc: { path: readonly string[]; query: Readonly<Record<string, string>> }): string {
  const query: Record<string, string> = { ...loc.query }
  delete query.layar
  return buildHash(loc.path, query)
}

export function closeWeeklyScreen(): Promise<boolean> {
  return backOrNavigate(reportHashWithoutScreen(getRouteLocation()), isWeeklyReportPath, { replace: true })
}

/** Puts focus on the report's title, as the chooser links do. */
export function focusReportTitle(): void {
  const h = document.querySelector<HTMLElement>('[data-report="weekly"] h2')
  if (!h) return
  h.setAttribute('tabindex', '-1')
  h.focus()
}
