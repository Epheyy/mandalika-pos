import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  native: true,
  current: vi.fn(),
  getInfo: vi.fn(),
  imports: 0,
}))

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => h.native } }))
vi.mock('@capacitor/app', () => {
  h.imports++
  return { App: { getInfo: h.getInfo } }
})
vi.mock('@capgo/capacitor-updater', () => {
  h.imports++
  return { CapacitorUpdater: { current: h.current } }
})

import { APP_VERSION_TIMEOUT_MS, currentAppVersion, readAppVersion, resetAppVersionForTests } from './appVersion'

beforeEach(() => {
  h.native = true
  h.imports = 0
  h.current.mockReset()
  h.getInfo.mockReset()
  resetAppVersionForTests()
})
afterEach(() => { vi.useRealTimers() })

describe('readAppVersion', () => {
  it('off-device resolves null and never imports the plugins', async () => {
    h.native = false
    expect(await readAppVersion()).toBeNull()
    expect(h.imports).toBe(0)
  })

  it('native reports the bundle version and the APK build as a number', async () => {
    h.current.mockResolvedValue({ bundle: { id: 'abc', version: '2.29.0' } })
    h.getInfo.mockResolvedValue({ build: '14' })
    expect(await readAppVersion()).toEqual({ appVersion: '2.29.0', nativeVersionCode: 14 })
  })

  it('builtin id reports builtin', async () => {
    h.current.mockResolvedValue({ bundle: { id: 'builtin', version: '2.3' } })
    h.getInfo.mockResolvedValue({ build: '14' })
    expect((await readAppVersion())?.appVersion).toBe('builtin')
  })

  it('a non-integer build is left out', async () => {
    h.current.mockResolvedValue({ bundle: { id: 'abc', version: '2.29.0' } })
    h.getInfo.mockResolvedValue({ build: '14a' })
    expect(await readAppVersion()).toEqual({ appVersion: '2.29.0' })
  })

  it('one plugin failing keeps the other', async () => {
    h.current.mockRejectedValue(new Error('nope'))
    h.getInfo.mockResolvedValue({ build: '9' })
    expect(await readAppVersion()).toEqual({ nativeVersionCode: 9 })
  })

  it('hung plugins resolve null after 1500 ms; one hung plugin keeps the other value', async () => {
    vi.useFakeTimers()
    h.current.mockReturnValue(new Promise(() => {}))
    h.getInfo.mockReturnValue(new Promise(() => {}))
    const both = readAppVersion()
    await vi.advanceTimersByTimeAsync(APP_VERSION_TIMEOUT_MS)
    expect(await both).toBeNull()

    resetAppVersionForTests()
    h.current.mockReturnValue(new Promise(() => {}))
    h.getInfo.mockResolvedValue({ build: '5' })
    const one = readAppVersion()
    await vi.advanceTimersByTimeAsync(APP_VERSION_TIMEOUT_MS)
    expect(await one).toEqual({ nativeVersionCode: 5 })
  })

  it('memoized: plugins are called once across readAppVersion and currentAppVersion', async () => {
    h.current.mockResolvedValue({ bundle: { id: 'abc', version: '2.29.0' } })
    h.getInfo.mockResolvedValue({ build: '14' })
    expect(currentAppVersion()).toBeNull()
    const a = await readAppVersion()
    const b = await readAppVersion()
    expect(b).toBe(a)
    expect(currentAppVersion()).toEqual({ appVersion: '2.29.0', nativeVersionCode: 14 })
    expect(h.current).toHaveBeenCalledTimes(1)
    expect(h.getInfo).toHaveBeenCalledTimes(1)
  })
})
