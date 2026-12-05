import { useState } from 'react'
import type { components } from '@mandalika/api'
import { nextAppliedLayout } from './posLayout'

type SyncPosLayout = components['schemas']['SyncPosLayout']

/** Holds the layout the cashier sees: a pulled change lands only while the cart is empty. */
export function useAppliedLayout(incoming: SyncPosLayout | undefined, cartEmpty: boolean): SyncPosLayout | undefined {
  const [applied, setApplied] = useState(incoming)
  const next = nextAppliedLayout(applied, incoming, cartEmpty)
  if (next !== applied) setApplied(next)
  return next
}
