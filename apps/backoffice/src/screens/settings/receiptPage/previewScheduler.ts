import type { ReceiptPageText } from '@mandalika/api'
import { PREVIEW_DEBOUNCE_MS, PREVIEW_PAUSED, errorNotice } from './receiptPageEdit'

export interface PagePreview {
  /** Last good HTML; kept while a newer draft is rendering, invalid or rate-limited. */
  html: string | null
  updating: boolean
  /** Server message for an invalid draft (400), the calm pause note on 429, else null. */
  error: string | null
}

export const EMPTY_PREVIEW: PagePreview = { html: null, updating: false, error: null }

type Render = (text: ReceiptPageText, rated: boolean) => Promise<{ html: string }>

export interface PreviewScheduler {
  /** Render this draft after the debounce; supersedes any earlier request. */
  schedule: (text: ReceiptPageText, rated: boolean) => void
  /** Drop the pending timer and ignore any answer still in flight (unmount). */
  cancel: () => void
}

/**
 * Debounced server preview. Each schedule() gets a request id; an answer whose id is no longer the latest is dropped.
 * The api client takes no AbortSignal, so superseded requests finish on the wire but are ignored.
 */
export function createPreviewScheduler(render: Render, emit: (s: PagePreview) => void): PreviewScheduler {
  let latest = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let state = EMPTY_PREVIEW
  const set = (next: PagePreview) => { state = next; emit(state) }

  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    latest++
  }

  const schedule = (text: ReceiptPageText, rated: boolean) => {
    cancel()
    const id = latest
    set({ ...state, updating: true })
    timer = setTimeout(() => {
      timer = undefined
      render(text, rated).then(
        (r) => { if (id === latest) set({ html: r.html, updating: false, error: null }) },
        (e: unknown) => {
          if (id !== latest) return
          const status = typeof e === 'object' && e !== null && 'status' in e ? (e as { status: unknown }).status : undefined
          const error = status === 429 ? PREVIEW_PAUSED : errorNotice(e, 'Pratinjau gagal dimuat.').text
          set({ ...state, updating: false, error })
        },
      )
    }, PREVIEW_DEBOUNCE_MS)
  }

  return { schedule, cancel }
}
