/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Build-time brand skin: mandalika (default) | flamboyan | performance. See docs/runbooks/brand-builds.md. */
  readonly VITE_BRAND?: string
  /** production (default) | staging. A staging build shows a STAGING marker; see src/appEnv.ts. */
  readonly VITE_APP_ENV?: string
  /** Backoffice address for the cashier menu link; production's when unset. */
  readonly VITE_BACKOFFICE_URL?: string
}
