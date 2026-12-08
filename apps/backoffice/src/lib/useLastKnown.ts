import { useState } from 'react'

interface Kept<T> {
  key: string
  value: T | undefined
}

/** The kept value after a render: a defined value replaces it, a new key clears it, otherwise it stays. */
export function nextKept<T>(prev: Kept<T>, key: string, value: T | undefined): Kept<T> {
  if (prev.key !== key) return { key, value }
  if (value !== undefined && value !== prev.value) return { key, value }
  return prev
}

/**
 * The last defined `value`, so a count does not blink away while a poll refetches for a new page or sort.
 * `resetKey` names what the value is about (the filter signature): when it changes the kept value is dropped, so a new
 * filter never shows the old filter's count. Still undefined before the FIRST answer for a key.
 */
export function useLastKnown<T>(value: T | undefined, resetKey = ''): T | undefined {
  const [kept, setKept] = useState<Kept<T>>({ key: resetKey, value })
  const next = nextKept(kept, resetKey, value)
  if (next !== kept) setKept(next)
  return next.value
}
