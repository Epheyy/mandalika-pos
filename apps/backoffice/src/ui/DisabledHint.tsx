import type { ReactNode } from 'react'
import { cn } from './cn'

interface DisabledHintProps {
  /** Point the disabled button at this with aria-describedby. */
  id: string
  children: ReactNode
  className?: string
}

/** Why a button is disabled, right next to it. */
export function DisabledHint({ id, children, className }: DisabledHintProps) {
  return (
    <p id={id} className={cn('text-[13px] text-ink-700', className)}>
      {children}
    </p>
  )
}
