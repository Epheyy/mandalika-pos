// Build guard for the web apps (S3): a staging build must never carry production's addresses, and a
// production build must never carry a staging server. Used by apps/*/vite.config.ts on `vite build`.
export const PRODUCTION_API_MARK = 'mandalika-pos-538849926142'
export const PRODUCTION_BACKOFFICE_HOST = 'mandalika-pos.pages.dev'
export const PRODUCTION_API_URL = 'https://mandalika-pos-538849926142.asia-southeast2.run.app'
export const PRODUCTION_APP_ID = 'com.mandalika.pos'
export const STAGING_APP_ID = 'com.mandalika.pos.staging'

const hostOf = (raw) => {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return ''
  }
}

// checkAppEnv({ appEnv, apiUrl, backofficeUrl, needsBackofficeUrl }): list of violations (empty = fine).
export function checkAppEnv({ appEnv = '', apiUrl = '', backofficeUrl = '', needsBackofficeUrl = false } = {}) {
  const v = []
  const env = appEnv.trim()
  if (env !== '' && env !== 'production' && env !== 'staging') {
    v.push(`VITE_APP_ENV must be production or staging (got '${env}')`)
    return v
  }
  const apiHost = hostOf(apiUrl)
  if (env === 'staging') {
    if (!apiHost) v.push('a staging build needs VITE_API_URL set to the staging server')
    else if (apiHost.includes(PRODUCTION_API_MARK)) v.push('a staging build must not use the production server address')
    else if (!apiHost.includes('mandalika-pos-staging')) v.push('a staging build needs the mandalika-pos-staging server address')
    if (needsBackofficeUrl) {
      const bo = hostOf(backofficeUrl)
      if (!bo) v.push('a staging build needs VITE_BACKOFFICE_URL set to the staging Backoffice')
      else if (!bo.includes('staging')) v.push('a staging build must link to a staging Backoffice address (production and its branch aliases are refused)')
    }
  } else {
    if (apiHost.includes('staging')) v.push('a build with a staging server address must set VITE_APP_ENV=staging')
    const bo = hostOf(backofficeUrl)
    if (bo && bo !== PRODUCTION_BACKOFFICE_HOST) v.push('a production build must link to the production Backoffice (or leave VITE_BACKOFFICE_URL unset)')
  }
  return v
}

export function assertAppEnv(input) {
  const v = checkAppEnv(input)
  if (v.length > 0) throw new Error(`app environment check failed: ${v.join('; ')}`)
}

// capacitorSettings({ appEnv, apiUrl }): the app id, name and OTA check address `cap sync` bakes into the
// APK. An empty address counts as unset (never a relative address); a staging build needs its own
// server address, and any environment/address mismatch throws.
export function capacitorSettings({ appEnv = '', apiUrl = '' } = {}) {
  const env = appEnv.trim()
  const api = apiUrl.trim().replace(/\/+$/, '')
  const staging = env === 'staging'
  const base = staging ? api : api || PRODUCTION_API_URL
  assertAppEnv({ appEnv: env, apiUrl: base })
  return {
    appId: staging ? STAGING_APP_ID : PRODUCTION_APP_ID,
    appName: staging ? 'Mandalika POS Staging' : 'Mandalika POS',
    updateUrl: `${base}/api/v1/ota/check`,
  }
}
