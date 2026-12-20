import test from 'node:test'
import assert from 'node:assert/strict'
import { checkAppEnv, assertAppEnv } from './app_env_guard.mjs'

const PROD_API = 'https://mandalika-pos-538849926142.asia-southeast2.run.app'
const STG_API = 'https://mandalika-pos-staging-538849926142.asia-southeast2.run.app'

test('production build with the production server passes', () => {
  assert.deepEqual(checkAppEnv({ appEnv: 'production', apiUrl: PROD_API }), [])
  assert.deepEqual(checkAppEnv({ apiUrl: PROD_API }), [])
})
test('unset address (local dev build) passes', () => {
  assert.deepEqual(checkAppEnv({}), [])
})
test('staging build with the staging server passes', () => {
  assert.deepEqual(
    checkAppEnv({ appEnv: 'staging', apiUrl: STG_API, backofficeUrl: 'https://staging.mandalika-pos.pages.dev', needsBackofficeUrl: true }),
    [],
  )
})
test('staging build with the production server fails', () => {
  assert.equal(checkAppEnv({ appEnv: 'staging', apiUrl: PROD_API }).length, 1)
})
test('staging build with no server address fails (relative address would reach nothing or production)', () => {
  assert.equal(checkAppEnv({ appEnv: 'staging', apiUrl: '' }).length, 1)
})
test('staging build linking to the production Backoffice fails, when the app uses the link', () => {
  const base = { appEnv: 'staging', apiUrl: STG_API, backofficeUrl: 'https://mandalika-pos.pages.dev', needsBackofficeUrl: true }
  assert.equal(checkAppEnv(base).length, 1)
  assert.equal(checkAppEnv({ ...base, backofficeUrl: '' }).length, 1)
  assert.deepEqual(checkAppEnv({ ...base, needsBackofficeUrl: false }), [])
})
test('staging build needs staging-named addresses, not just not-production', () => {
  assert.equal(checkAppEnv({ appEnv: 'staging', apiUrl: 'https://api.example.com' }).length, 1)
  const base = { appEnv: 'staging', apiUrl: STG_API, needsBackofficeUrl: true }
  assert.equal(checkAppEnv({ ...base, backofficeUrl: 'https://main.mandalika-pos.pages.dev' }).length, 1)
  assert.deepEqual(checkAppEnv({ ...base, backofficeUrl: 'https://staging.mandalika-pos.pages.dev' }), [])
})
test('production build with a stray staging Backoffice link fails; production or unset passes', () => {
  assert.equal(checkAppEnv({ apiUrl: PROD_API, backofficeUrl: 'https://staging.mandalika-pos.pages.dev' }).length, 1)
  assert.deepEqual(checkAppEnv({ apiUrl: PROD_API, backofficeUrl: 'https://mandalika-pos.pages.dev' }), [])
  assert.deepEqual(checkAppEnv({ apiUrl: PROD_API, backofficeUrl: '' }), [])
})
test('production build with a staging server fails', () => {
  assert.equal(checkAppEnv({ apiUrl: STG_API }).length, 1)
  assert.equal(checkAppEnv({ appEnv: 'production', apiUrl: STG_API }).length, 1)
})
test('a typo in VITE_APP_ENV fails', () => {
  assert.equal(checkAppEnv({ appEnv: 'stagng', apiUrl: STG_API }).length, 1)
  assert.equal(checkAppEnv({ appEnv: 'Staging', apiUrl: STG_API }).length, 1)
})
test('assertAppEnv throws with the reasons', () => {
  assert.throws(() => assertAppEnv({ appEnv: 'staging', apiUrl: PROD_API }), /production server address/)
  assert.doesNotThrow(() => assertAppEnv({ apiUrl: PROD_API }))
})

import { capacitorSettings } from './app_env_guard.mjs'

test('capacitorSettings: production default keeps the live app id and address', () => {
  assert.deepEqual(capacitorSettings({}), {
    appId: 'com.mandalika.pos',
    appName: 'Mandalika POS',
    updateUrl: `${PROD_API}/api/v1/ota/check`,
  })
})
test('capacitorSettings: an empty address is treated as unset, never relative', () => {
  assert.equal(capacitorSettings({ apiUrl: '' }).updateUrl, `${PROD_API}/api/v1/ota/check`)
  assert.equal(capacitorSettings({ apiUrl: '  ' }).updateUrl, `${PROD_API}/api/v1/ota/check`)
})
test('capacitorSettings: staging gets its own id, name and address (trailing slash trimmed)', () => {
  assert.deepEqual(capacitorSettings({ appEnv: 'staging', apiUrl: `${STG_API}/` }), {
    appId: 'com.mandalika.pos.staging',
    appName: 'Mandalika POS Staging',
    updateUrl: `${STG_API}/api/v1/ota/check`,
  })
})
test('capacitorSettings: staging with an empty or production address throws', () => {
  assert.throws(() => capacitorSettings({ appEnv: 'staging', apiUrl: '' }), /staging server/)
  assert.throws(() => capacitorSettings({ appEnv: 'staging', apiUrl: PROD_API }), /production server address/)
})
test('capacitorSettings: production app with a staging address throws', () => {
  assert.throws(() => capacitorSettings({ apiUrl: STG_API }), /VITE_APP_ENV=staging/)
})
