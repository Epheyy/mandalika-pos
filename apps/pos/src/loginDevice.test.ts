import { describe, expect, it } from 'vitest'
import type { KV } from '@mandalika/sync'
import { TERMINAL_KEY } from './terminalBinding'
import { loginDeviceFor } from './loginDevice'

function memKV(seed: Record<string, string> = {}): KV {
  const m = new Map(Object.entries(seed))
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => { m.set(k, v) },
    remove: (k) => { m.delete(k) },
    setDurable: async (k, v) => { m.set(k, v) },
    removeDurable: async (k) => { m.delete(k) },
  }
}

const binding = JSON.stringify({ outletId: 'out-9', outletName: 'BSD', ownerUserId: 'u1', ownerName: 'Rey', boundAt: '' })

describe('loginDeviceFor', () => {
  it('is undefined while the terminal is unbound', () => {
    expect(loginDeviceFor(memKV())).toBeUndefined()
  })

  it('returns the bound outlet and the stored device id', () => {
    const kv = memKV({ [TERMINAL_KEY]: binding, 'mandalika.pos.deviceId': 'dev-7' })
    expect(loginDeviceFor(kv)).toEqual({ deviceId: 'dev-7', outletId: 'out-9' })
  })

  it('returns the same device id on every call', () => {
    const kv = memKV({ [TERMINAL_KEY]: binding })
    expect(loginDeviceFor(kv)?.deviceId).toBe(loginDeviceFor(kv)?.deviceId)
  })

  it('is undefined, not thrown, when the KV read fails', () => {
    const kv = { ...memKV(), get: () => { throw new Error('storage gone') } }
    expect(loginDeviceFor(kv)).toBeUndefined()
  })
})
