import type { HTMLAttributes } from 'react'
import { cn } from './cn'

/** Standard surface: flat ERP panel, shared border and corner radius. */
export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('bg-white rounded-md border border-paper-2', className)} {...rest}>
      {children}
    </div>
  )
}
