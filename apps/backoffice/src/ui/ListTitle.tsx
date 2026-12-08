import type { ReactNode } from 'react'
import { cn } from './cn'
import { formatCount } from '../lib/countLabel'

interface ListTitleProps {
  title: ReactNode
  /** Shown as "title (1.250)"; id-ID grouping. */
  count?: number
  /** Muted text after the title. */
  description?: ReactNode
  /** Right side: text links or small ghost buttons ("Kolom", "Kelola segmen"). */
  actions?: ReactNode
  className?: string
}

/** The title row of a list card. */
export function ListTitle({ title, count, description, actions, className }: ListTitleProps) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2', className)}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <h3 className="text-sm font-bold text-ink-900">
          {title}
          {count !== undefined && ` (${formatCount(count)})`}
        </h3>
        {description && <p className="text-[13px] text-ink-700">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}
