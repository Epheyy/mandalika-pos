// Which deployment this web build is (build-time VITE_APP_ENV): production (default) or staging.
// A staging build shows a fixed STAGING marker and a title prefix, so nobody mistakes it for the
// live system. The build itself refuses mismatched addresses (scripts/ci/app_env_guard.mjs).
export type AppEnv = 'production' | 'staging'

export function resolveAppEnv(raw: string | undefined): AppEnv {
  return raw?.trim() === 'staging' ? 'staging' : 'production'
}

export const APP_ENV: AppEnv = resolveAppEnv(import.meta.env.VITE_APP_ENV)
export const IS_STAGING = APP_ENV === 'staging'

/** The Backoffice this build links to (the cashier menu). Production's address unless the build sets one. */
export const BACKOFFICE_URL: string = import.meta.env.VITE_BACKOFFICE_URL || 'https://mandalika-pos.pages.dev'

export const STAGING_TITLE_PREFIX = 'STAGING · '

/** The window title for an environment: staging gets the prefix once, production is unchanged. */
export function titleFor(env: AppEnv, title: string): string {
  return env === 'staging' && !title.startsWith(STAGING_TITLE_PREFIX) ? STAGING_TITLE_PREFIX + title : title
}

interface MarkerDoc {
  title: string
  body: { appendChild(node: unknown): unknown }
  createElement(tag: string): { id: string; textContent: string | null; setAttribute(name: string, value: string): void; style: { cssText: string } }
  getElementById(id: string): unknown
}

const MARKER_ID = 'staging-marker'
const MARKER_STYLE =
  'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;' +
  'background:#b42318;color:#fff;font:700 11px/1 system-ui,sans-serif;letter-spacing:.08em;' +
  'padding:3px 10px;border-radius:0 0 8px 8px;opacity:.92'

/** Staging only: prefix the title and add a fixed STAGING label. Idempotent; a no-op in production. */
export function installStagingMarker(doc: MarkerDoc = document as unknown as MarkerDoc, env: AppEnv = APP_ENV): void {
  if (env !== 'staging') return
  doc.title = titleFor(env, doc.title)
  if (doc.getElementById(MARKER_ID)) return
  const el = doc.createElement('div')
  el.id = MARKER_ID
  el.setAttribute('aria-hidden', 'true')
  el.textContent = 'STAGING'
  el.style.cssText = MARKER_STYLE
  doc.body.appendChild(el)
}
