import type { ReactNode } from 'react'
import { Card } from './Card'
import { cn } from './cn'

export interface StatTile {
  /** Key when two tiles can share a label; defaults to the label. */
  id?: string
  label: string
  /** Already formatted (money keeps its minus sign). */
  value: string
  /** Visible line under the value: a sub count, or what the number means. */
  note?: ReactNode
  /** Money below zero: red, next to the minus sign (never colour alone). */
  negative?: boolean
}

interface StatTilesProps {
  tiles: readonly StatTile[]
  className?: string
  /** Replaces the default auto-fit grid-cols class (cn does not merge conflicting utilities). */
  columns?: string
  /** Accessible name of the list. */
  label?: string
  /** Id of a visible heading that names the list (wins over label). */
  labelledBy?: string
}
const AUTO_FIT = 'grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]'

/** A responsive grid of summary tiles: small label on top, the value under it, an optional note. A description list, so the label belongs to its value. */
export function StatTiles({ tiles, className, columns, label, labelledBy }: StatTilesProps) {
  return (
    <dl role={label || labelledBy ? 'group' : undefined} aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} className={cn('grid gap-3', columns ?? AUTO_FIT, className)}>
      {tiles.map((t) => (
        <Card key={t.id ?? t.label} className="min-w-0 p-4">
          <dt className="text-xs font-bold tracking-wider uppercase text-ink-500">{t.label}</dt>
          <dd className={cn('mt-1 break-words text-xl font-bold tracking-tight tabular-nums', t.negative ? 'text-danger' : 'text-ink-900')}>{t.value}</dd>
          {t.note && <dd className="mt-0.5 text-xs text-ink-500">{t.note}</dd>}
        </Card>
      ))}
    </dl>
  )
}
