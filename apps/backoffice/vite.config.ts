import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { assertAppEnv } from '../../scripts/ci/app_env_guard.mjs'

export default defineConfig(({ command, mode }) => {
  // A build must not mix environments (staging build with production's server, or the reverse).
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    assertAppEnv({ appEnv: env.VITE_APP_ENV, apiUrl: env.VITE_API_URL })
  }
  return { plugins: [react(), tailwindcss()], server: { port: 5174 } }
})
