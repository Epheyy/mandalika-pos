import { useCallback, useEffect, useState } from 'react'
import type { Order } from '@mandalika/api'
import { api } from '../../api'
import { orderRefundSignature } from './refundSelection'

/** What the refund and void forms get: whether to hold every step towards a send, and how to reload first. */
export interface FreshGuard {
  /** True while the order is not known to be current (stale and not loaded yet, loading, or the load failed). */
  blocked: boolean
  /** Load the order now (after a timeout or a 409): the data the forms show is then really current. */
  refresh: () => Promise<Order | null>
  /**
   * Run before every send. The order is always loaded first, also while the list has the row: that copy can be old
   * (failed polls, a sleeping tab, the 12 s between two polls). 'failed' = could not load,
   * 'changed' = refundable quantities or status moved since `seen` (the form re-checks and asks again), 'ok' = go ahead.
   * `seen` is the orderRefundSignature the person last worked with, so a change that came in with a poll counts too.
   */
  ensure: (seen: string) => Promise<{ state: 'ok' | 'changed' | 'failed'; signature: string }>
}

/**
 * The order shown in the panel. While the list has the row it is that row. When a reload moved the row off the
 * page (`stale`) the order is loaded by id, so a refund or void is never prepared on a copy that another tablet
 * or an earlier saved request may already have used up (the server only checks what is left).
 */
export function useFreshOrder(row: Order, stale: boolean) {
  const [loaded, setLoaded] = useState<{ base: Order; order: Order } | null>(null)
  const [failed, setFailed] = useState<Order | null>(null)
  const [busy, setBusy] = useState(false)

  const haveFresh = !!loaded && loaded.base === row
  const current = haveFresh ? loaded.order : row
  // Stale and not loaded yet (and the last try for this copy did not fail): load it now.
  const autoLoading = stale && !haveFresh && failed !== row
  useEffect(() => {
    if (!autoLoading) return
    let ignore = false
    api.getOrder(row.id).then(
      (order) => { if (!ignore) setLoaded({ base: row, order }) },
      () => { if (!ignore) setFailed(row) },
    )
    return () => { ignore = true }
  }, [autoLoading, row])

  /** Load now (a retry, after a timeout or 409, or after a refund or void); null when it failed. */
  const load = useCallback(async (): Promise<Order | null> => {
    setBusy(true)
    setFailed(null)
    try {
      const order = await api.getOrder(row.id)
      setLoaded({ base: row, order })
      return order
    } catch {
      setFailed(row)
      return null
    } finally {
      setBusy(false)
    }
  }, [row])

  const ensure = useCallback(async (seen: string) => {
    const fresh = await load()
    if (!fresh) return { state: 'failed' as const, signature: seen }
    const signature = orderRefundSignature(fresh)
    return { state: signature === seen ? ('ok' as const) : ('changed' as const), signature }
  }, [load])

  const status: 'idle' | 'loading' | 'error' = busy || autoLoading ? 'loading' : failed === row ? 'error' : 'idle'
  const blocked = status !== 'idle' || (stale && !haveFresh)
  const changed = haveFresh && orderRefundSignature(loaded.order) !== orderRefundSignature(row)
  const guard: FreshGuard = { blocked, refresh: load, ensure }
  return { order: current, status, changed, blocked, guard, retry: load }
}
