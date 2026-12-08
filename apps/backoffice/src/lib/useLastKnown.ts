import { useState } from 'react'

interface Kept<T> {
  key: string
  value: T | undefined
  /** Set right after a key change: the response object that still belongs to the previous key. */
  staleSource?: unknown
  isBlocked?: boolean
}

/**
 * The kept value after a render. A defined value replaces it, a new key clears it, otherwise it stays.
 * After a key change the value is refused while `source` is still the response object of the previous key
 * (the polled hook only clears its data in an effect, so that render still carries the old answer).
 */
export function nextKept<T>(prev: Kept<T>, key: string, value: T | undefined, source?: unknown): Kept<T> {
  if (prev.key !== key) return { key, value: undefined, staleSource: source, isBlocked: true }
  if (prev.isBlocked) {
    if (source === prev.staleSource) return prev
    return { key, value }
  }
  if (value !== undefined && value !== prev.value) return { key, value }
  return prev
}

/**
 * The last defined `value`, so a count does not blink away while a poll refetches for a new page or sort.
 * `resetKey` names what the value is about (the filter signature): when it changes the kept value is dropped, so a new
 * filter never shows the old filter's count. `source` is the response object `value` is derived from; after a key change
 * a value is accepted again only once a new response object arrives. Still undefined before the FIRST answer for a key.
 */
export function useLastKnown<T>(value: T | undefined, resetKey: string, source: unknown): T | undefined {
  const [kept, setKept] = useState<Kept<T>>({ key: resetKey, value })
  const next = nextKept(kept, resetKey, value, source)
  if (next !== kept) setKept(next)
  return next.value
}
