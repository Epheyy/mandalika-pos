import { getDeviceId, type KV } from '@mandalika/sync'
import { readBinding } from './terminalBinding'

/** The terminal and outlet this tablet signs in from, for Riwayat Login. Optional data: when the
 *  tablet is unbound or storage cannot be read, sign-in goes ahead without it. */
export function loginDeviceFor(kv: KV): { deviceId: string; outletId: string } | undefined {
  try {
    const binding = readBinding(kv)
    if (!binding) return undefined
    return { deviceId: getDeviceId(kv), outletId: binding.outletId }
  } catch {
    return undefined
  }
}
