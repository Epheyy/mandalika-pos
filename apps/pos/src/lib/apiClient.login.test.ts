import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createClient } from '@mandalika/api'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const AUTH = { data: { access: 'a', refresh: 'r', user: { id: 'u1' } } }
const DEVICE = { deviceId: 'dev-1', outletId: 'out-1' }
const VERSION = { appVersion: '2.29.0', nativeVersionCode: 14 }

const api = () => createClient({ baseUrl: 'http://x', getToken: () => null })
const bodies = () => vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)))

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()) })
afterEach(() => { vi.unstubAllGlobals() })

describe('login with a terminal', () => {
  it('sends the device fields with the first request', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json(200, AUTH))
    await api().login('a@b.c', 'pw', DEVICE)
    expect(bodies()).toEqual([{ email: 'a@b.c', password: 'pw', deviceId: 'dev-1', outletId: 'out-1' }])
  })

  it('retries once with exactly { email, password } on a 400 and returns that result', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(400, { error: 'invalid body' }))
      .mockResolvedValueOnce(json(200, AUTH))
    const d = await api().login('a@b.c', 'pw', DEVICE)
    expect(d.access).toBe('a')
    expect(bodies()).toEqual([
      { email: 'a@b.c', password: 'pw', deviceId: 'dev-1', outletId: 'out-1' },
      { email: 'a@b.c', password: 'pw' },
    ])
  })

  it('does not loop: a second 400 is thrown after exactly two requests', async () => {
    vi.mocked(fetch).mockImplementation(async () => json(400, { error: 'invalid body' }))
    await expect(api().login('a@b.c', 'pw', DEVICE)).rejects.toMatchObject({ status: 400 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([401, 413, 429, 500, 503])('a %i is thrown without a retry', async (status) => {
    vi.mocked(fetch).mockImplementation(async () => json(status, { error: 'x' }))
    await expect(api().login('a@b.c', 'pw', DEVICE)).rejects.toMatchObject({ status })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a network error is thrown without a retry', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))
    const e = await api().login('a@b.c', 'pw', DEVICE).catch((x) => x as ApiError)
    expect(e).toMatchObject({ status: 0, kind: 'network' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('sends the version with the device fields', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json(200, AUTH))
    await api().login('a@b.c', 'pw', DEVICE, VERSION)
    expect(bodies()).toEqual([{ email: 'a@b.c', password: 'pw', ...DEVICE, ...VERSION }])
  })

  it('sends the version without a device', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json(200, AUTH))
    await api().login('a@b.c', 'pw', undefined, VERSION)
    expect(bodies()).toEqual([{ email: 'a@b.c', password: 'pw', ...VERSION }])
  })

  it('a 400 with a device and a version retries once keeping the device, dropping the version', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(400, { error: 'invalid body' }))
      .mockResolvedValueOnce(json(200, AUTH))
    await api().login('a@b.c', 'pw', DEVICE, VERSION)
    expect(bodies()).toEqual([
      { email: 'a@b.c', password: 'pw', ...DEVICE, ...VERSION },
      { email: 'a@b.c', password: 'pw', deviceId: 'dev-1', outletId: 'out-1' },
    ])
  })

  it('a 400 with only a version retries once with exactly { email, password }', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(400, { error: 'invalid body' }))
      .mockResolvedValueOnce(json(200, AUTH))
    await api().login('a@b.c', 'pw', undefined, VERSION)
    expect(bodies()).toEqual([{ email: 'a@b.c', password: 'pw', ...VERSION }, { email: 'a@b.c', password: 'pw' }])
  })

  it('without a device or version there is one request, and a 400 is not retried', async () => {
    vi.mocked(fetch).mockImplementation(async () => json(400, { error: 'invalid body' }))
    await expect(api().login('a@b.c', 'pw')).rejects.toMatchObject({ status: 400 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(bodies()).toEqual([{ email: 'a@b.c', password: 'pw' }])
  })
})
