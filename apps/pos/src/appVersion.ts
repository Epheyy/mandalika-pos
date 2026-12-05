/**
 * The tablet's own version, read once: the OTA bundle version (Capgo) and the APK versionCode.
 * Never throws and never blocks boot: each plugin read is bounded, and a failed or hung one is left out.
 * Reported on the sync version poll and at sign-in so the Backoffice can show which tablets are current.
 */

import { Capacitor } from '@capacitor/core'
import type { AppVersionInfo } from '@mandalika/api'

export const APP_VERSION_TIMEOUT_MS = 1500

let memo: Promise<AppVersionInfo | null> | null = null
let resolved: AppVersionInfo | null = null

/** Resolves to `fallback` when `work` fails or takes longer than the timeout. The timer never outlives the race. */
function bounded<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), APP_VERSION_TIMEOUT_MS)
    const done = (v: T) => { clearTimeout(timer); resolve(v) }
    try {
      work().then(done, () => done(fallback))
    } catch {
      done(fallback)
    }
  })
}

async function readBundleVersion(): Promise<string | undefined> {
  const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
  const { bundle } = await CapacitorUpdater.current()
  // The built-in bundle's version field is whatever the APK shipped with; the id is the truth.
  if (bundle.id === 'builtin') return 'builtin'
  return bundle.version ? String(bundle.version) : undefined
}

async function readVersionCode(): Promise<number | undefined> {
  const { App } = await import('@capacitor/app')
  const { build } = await App.getInfo()
  // `build` is the versionCode as a string on Android; anything that is not a positive integer is left out.
  if (!/^[0-9]+$/.test(String(build))) return undefined
  const n = Number(build)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

async function read(): Promise<AppVersionInfo | null> {
  try {
    if (!Capacitor.isNativePlatform()) return null
    const [appVersion, nativeVersionCode] = await Promise.all([
      bounded(readBundleVersion, undefined),
      bounded(readVersionCode, undefined),
    ])
    if (appVersion === undefined && nativeVersionCode === undefined) return null
    return {
      ...(appVersion !== undefined ? { appVersion } : {}),
      ...(nativeVersionCode !== undefined ? { nativeVersionCode } : {}),
    }
  } catch {
    return null
  }
}

/** Memoized; never rejects. */
export function readAppVersion(): Promise<AppVersionInfo | null> {
  if (!memo) {
    memo = read().then((v) => { resolved = v; return v })
  }
  return memo
}

/** Synchronous view for the sync poll: null until the read has finished. Starts the read on first call. */
export function currentAppVersion(): AppVersionInfo | null {
  void readAppVersion()
  return resolved
}

export function resetAppVersionForTests(): void {
  memo = null
  resolved = null
}
