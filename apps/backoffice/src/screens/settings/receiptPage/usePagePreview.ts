import { useEffect, useRef, useState } from 'react'
import type { ReceiptPageText } from '@mandalika/api'
import { api } from '../../../api'
import { EMPTY_PREVIEW, createPreviewScheduler, type PagePreview, type PreviewScheduler } from './previewScheduler'

export type { PagePreview }

/** Renders the unsaved draft on the server shortly after the last change (see createPreviewScheduler). */
export function usePagePreview(text: ReceiptPageText | null, rated: boolean): PagePreview {
  const [state, setState] = useState<PagePreview>(EMPTY_PREVIEW)
  const scheduler = useRef<PreviewScheduler | null>(null)

  useEffect(() => {
    const s = createPreviewScheduler((t, r) => api.previewReceiptPage(t, r), setState)
    scheduler.current = s
    return () => { s.cancel(); scheduler.current = null }
  }, [])

  useEffect(() => {
    if (text) scheduler.current?.schedule(text, rated)
  }, [text, rated])

  return state
}
