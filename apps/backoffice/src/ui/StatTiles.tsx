import type { ReactNode } from 'react'
import { Card } from './Card'
import { cn } from './cn'

export interface StatTile {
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
}

/** A responsive grid of summary tiles: small label on top, the value under it, an optional note. A description list, so the label belongs to its value. */
export function StatTiles({ tiles, className }: StatTilesProps) {
  return (
    <dl className={cn('grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4', className)}>
      {tiles.map((t) => (
        <Card key={t.label} className="p-4">
          <dt className="text-xs text-ink-500">{t.label}</dt>
          <dd className={cn('mt-1 text-xl font-black', t.negative ? 'text-danger' : 'text-ink-900')}>{t.value}</dd>
          {t.note && <dd className="mt-0.5 text-xs text-ink-500">{t.note}</dd>}
        </Card>
      ))}
    </dl>
  )
}
