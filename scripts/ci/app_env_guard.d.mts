export const PRODUCTION_API_MARK: string
export const PRODUCTION_BACKOFFICE_HOST: string
export const PRODUCTION_API_URL: string
export const PRODUCTION_APP_ID: string
export const STAGING_APP_ID: string
export interface AppEnvInput {
  appEnv?: string
  apiUrl?: string
  backofficeUrl?: string
  needsBackofficeUrl?: boolean
}
export function checkAppEnv(input?: AppEnvInput): string[]
export function assertAppEnv(input?: AppEnvInput): void
export function capacitorSettings(input?: { appEnv?: string; apiUrl?: string }): { appId: string; appName: string; updateUrl: string }
