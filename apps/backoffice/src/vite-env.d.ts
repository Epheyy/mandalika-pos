/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** production (default) | staging. A staging build shows a STAGING marker; see src/appEnv.ts. */
  readonly VITE_APP_ENV?: string
}
