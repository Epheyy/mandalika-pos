/** Recharts renders SVG. Resolve the same semantic tokens as the surrounding controls.
 * Each series also has a text label. The neutral series are for categories, never status. */
export const CHART_PRIMARY = 'var(--primary)'
export const CHART_GRID = 'var(--border)'
export const CHART_AXIS = 'var(--muted-foreground)'
export const CHART_SERIES = [
  CHART_PRIMARY, 'var(--sidebar-accent)', 'var(--accent-foreground)', 'var(--secondary)',
  'var(--foreground)', 'var(--muted-foreground)', 'var(--input)', 'var(--muted)',
] as const

export const CHART_TOOLTIP = {
  borderRadius: 'var(--radius)',
  border: '1px solid var(--border)',
  backgroundColor: 'var(--popover)',
  boxShadow: 'var(--shadow-elevated-value)',
} as const
