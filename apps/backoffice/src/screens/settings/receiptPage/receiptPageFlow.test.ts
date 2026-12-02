import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type ReceiptPageText } from '@mandalika/api'
import { createPreviewScheduler, type PagePreview } from './previewScheduler'
import { PREVIEW_DEBOUNCE_MS, PREVIEW_PAUSED, STALE_FALLBACK, saveReceiptPage } from './receiptPageEdit'

type Html = { html: string }
const T = (title: string) => ({ receiptTitle: title, tagLabels: {} }) as unknown as ReceiptPageText
function deferred() {
  let resolve!: (v: Html) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<Html>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('createPreviewScheduler', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const setup = (render = vi.fn((t: ReceiptPageText) => Promise.resolve({ html: `<p>${t.receiptTitle}</p>` }))) => {
    const states: PagePreview[] = []
    const s = createPreviewScheduler(render, (p) => states.push(p))
    return { render, states, s, last: () => states[states.length - 1] }
  }

  it('debounces: only the last of a burst is rendered, after the delay', async () => {
    const { render, s, last } = setup()
    s.schedule(T('a'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS - 1)
    s.schedule(T('ab'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS - 1)
    expect(render).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(render).toHaveBeenCalledTimes(1)
    expect(render.mock.calls[0][0].receiptTitle).toBe('ab')
    expect(last()).toEqual({ html: '<p>ab</p>', updating: false, error: null })
  })

  it('marks updating as soon as a change is scheduled', () => {
    const { s, last } = setup()
    s.schedule(T('a'), false)
    expect(last().updating).toBe(true)
  })

  it('drops a stale answer that arrives after a newer request', async () => {
    const first = deferred()
    const second = deferred()
    const render = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { s, last } = setup(render)
    s.schedule(T('one'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    s.schedule(T('two'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    second.resolve({ html: '<p>two</p>' })
    await flush()
    first.resolve({ html: '<p>one</p>' })
    await flush()
    expect(last().html).toBe('<p>two</p>')
  })

  it('drops a stale failure too', async () => {
    const first = deferred()
    const render = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce({ html: '<p>two</p>' })
    const { s, last } = setup(render)
    s.schedule(T('one'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    s.schedule(T('two'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    first.reject(new ApiError(400, 'stale'))
    await flush()
    expect(last()).toEqual({ html: '<p>two</p>', updating: false, error: null })
  })

  it('keeps the last good html and reports the server message on 400', async () => {
    const render = vi.fn().mockResolvedValueOnce({ html: '<p>ok</p>' }).mockRejectedValueOnce(new ApiError(400, 'Judul struk maksimal 40 karakter'))
    const { s, last } = setup(render)
    s.schedule(T('ok'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    s.schedule(T('bad'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    expect(last()).toEqual({ html: '<p>ok</p>', updating: false, error: 'Judul struk maksimal 40 karakter' })
  })

  it('shows a calm pause note on 429 and keeps the last good html', async () => {
    const render = vi.fn().mockResolvedValueOnce({ html: '<p>ok</p>' }).mockRejectedValueOnce(new ApiError(429, 'Terlalu banyak permintaan'))
    const { s, last } = setup(render)
    s.schedule(T('ok'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    s.schedule(T('more'), false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    expect(last()).toEqual({ html: '<p>ok</p>', updating: false, error: PREVIEW_PAUSED })
  })

  it('cancel stops a pending timer and ignores an answer in flight', async () => {
    const inflight = deferred()
    const render = vi.fn().mockReturnValue(inflight.promise)
    const { s, states } = setup(render)
    s.schedule(T('a'), false)
    s.cancel()
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS * 2)
    expect(render).not.toHaveBeenCalled()
    s.schedule(T('b'), true)
    await vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE_MS)
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ receiptTitle: 'b' }), true)
    const before = states.length
    s.cancel()
    inflight.resolve({ html: '<p>late</p>' })
    await flush()
    expect(states.length).toBe(before)
  })
})

describe('saveReceiptPage', () => {
  const ok = { text: T('new'), defaults: T('d'), version: 8, isDefault: false, placeholders: [] }

  it('sends the draft with the version that was loaded and returns the fresh settings', async () => {
    const update = vi.fn().mockResolvedValue(ok)
    const draft = T('new')
    const r = await saveReceiptPage(update, draft, 7)
    expect(update).toHaveBeenCalledWith(draft, 7)
    expect(r.kind === 'ok' && r.settings.version).toBe(8)
  })
  it('409 becomes a stale notice that offers a reload', async () => {
    const r = await saveReceiptPage(() => Promise.reject(new ApiError(409, '')), T('x'), 1)
    expect(r).toEqual({ kind: 'error', notice: { text: STALE_FALLBACK, reload: true } })
  })
  it('400 shows the server message without a reload', async () => {
    const r = await saveReceiptPage(() => Promise.reject(new ApiError(400, 'Judul struk maksimal 40 karakter')), T('x'), 1)
    expect(r).toEqual({ kind: 'error', notice: { text: 'Judul struk maksimal 40 karakter', reload: false } })
  })
  it('refuses a malformed success body', async () => {
    const r = await saveReceiptPage(() => Promise.resolve({ nope: true }), T('x'), 1)
    expect(r.kind).toBe('error')
  })
})
