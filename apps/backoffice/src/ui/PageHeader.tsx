import type { ReactNode } from 'react'
import { cn } from './cn'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  /** Shown next to the title, outside the h1 so its text stays exact ("312 produk"). */
  count?: ReactNode
  /** Right-aligned action controls (buttons, tabs, switchers). */
  actions?: ReactNode
  /** A muted line under the title ("3 menunggu"); `count` keeps its inline place beside the title. */
  meta?: ReactNode
  /** The page's view tabs, full width under the title and actions row. */
  tabs?: ReactNode
  className?: string
}

/** Consistent screen header: title + subtitle on the left, actions on the right. */
export function PageHeader({ title, subtitle, count, actions, meta, tabs, className }: PageHeaderProps) {
  const row = (
    <div className={cn('flex items-start justify-between gap-4 flex-wrap', !tabs && className)}>
      <div className="min-w-0">
        {count ? (
          <div className="flex items-baseline gap-2">
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
            <span className="text-sm font-bold text-ink-700">{count}</span>
          </div>
        ) : (
          <h1 className="text-xl md:text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
        )}
        {meta && <p className="mt-1 text-sm text-ink-500">{meta}</p>}
        {subtitle && <p className="mt-1 text-sm text-ink-700">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  )
  if (!tabs) return row
  return (
    <div className={className}>
      {row}
      <div className="mt-3">{tabs}</div>
    </div>
  )
}
