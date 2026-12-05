import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncEngine, type ApiLike } from './engine'
import type { AppVersionInfo } from '@mandalika/api'
import { controllableKV } from './testFixtures/controllableKV'

beforeEach(() => { vi.stubGlobal('navigator', { onLine: true }) })
afterEach(() => { vi.unstubAllGlobals() })

const versionOk = { data: { version: 0, dataManifest: {} } }

async function pollPath(appVersion?: () => AppVersionInfo | null) {
  const request = vi.fn().mockResolvedValue(versionOk)
  const { kv } = controllableKV()
  const engine = new SyncEngine({ request: request as unknown as ApiLike['request'] }, {}, kv, { actor: null, appVersion })
  await engine.checkVersion()
  return {
    path: request.mock.calls[0][1] as string,
    deviceId: encodeURIComponent((engine as unknown as { deviceId: string }).deviceId),
  }
}

describe('version poll reports the app version', () => {
  it('no getter keeps the exact old path', async () => {
    const { path, deviceId } = await pollPath()
    expect(path).toBe(`/api/v1/sync/version?deviceId=${deviceId}`)
  })

  it('getter returning null keeps the exact old path', async () => {
    const { path, deviceId } = await pollPath(() => null)
    expect(path).toBe(`/api/v1/sync/version?deviceId=${deviceId}`)
  })

  it('adds both params, URL-encoded', async () => {
    const { path, deviceId } = await pollPath(() => ({ appVersion: '2.29.0', nativeVersionCode: 14 }))
    expect(path).toBe(`/api/v1/sync/version?deviceId=${deviceId}&appVersion=2.29.0&nativeVersionCode=14`)
    const odd = await pollPath(() => ({ appVersion: 'a b&c' }))
    expect(odd.path).toContain('&appVersion=a%20b%26c')
  })

  it('only the present field is added', async () => {
    const a = await pollPath(() => ({ appVersion: 'builtin' }))
    expect(a.path).toBe(`/api/v1/sync/version?deviceId=${a.deviceId}&appVersion=builtin`)
    const b = await pollPath(() => ({ nativeVersionCode: 7 }))
    expect(b.path).toBe(`/api/v1/sync/version?deviceId=${b.deviceId}&nativeVersionCode=7`)
  })

  it('a throwing getter still polls with the old path', async () => {
    const { path, deviceId } = await pollPath(() => { throw new Error('boom') })
    expect(path).toBe(`/api/v1/sync/version?deviceId=${deviceId}`)
  })
})
