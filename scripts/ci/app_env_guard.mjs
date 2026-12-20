// Build guard for the web apps (S3): a staging build must never carry production's addresses, and a
// production build must never carry a staging server. Used by apps/*/vite.config.ts on `vite build`.
export const PRODUCTION_API_MARK = 'mandalika-pos-538849926142'
export const PRODUCTION_BACKOFFICE_HOST = 'mandalika-pos.pages.dev'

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
