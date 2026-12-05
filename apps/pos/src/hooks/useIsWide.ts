import { useSyncExternalStore } from 'react'

const WIDE_QUERY = '(min-width: 40rem)' // Tailwind v4 `sm`

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mq = window.matchMedia(WIDE_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

function getSnapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches
}

/** True at sm+ widths. False where matchMedia is missing (node tests, SSR). */
export function useIsWide(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
