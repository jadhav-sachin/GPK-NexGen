import { defineConfig } from '@playwright/test'
import { routes } from '@nivaran/contracts'

const baseURL = 'http://127.0.0.1:4173'
const env = {
  NODE_ENV: 'test', PORT: '3173', TRACE_EXPORT: 'false',
  DATABASE_URL: '', DATABASE_CA_FILE: '', GEMINI_API_KEY: '',
  SUPABASE_URL: '', SUPABASE_ANON_KEY: '', LANGFUSE_PUBLIC_KEY: '', LANGFUSE_SECRET_KEY: '',
}

export default defineConfig({
  testDir: 'tests/browser',
  workers: 1,
  use: {
    baseURL,
    ...(process.platform === 'win32' && !process.env.CI ? { channel: 'chrome' } : {}),
  },
  webServer: [
    { command: 'npm run dev -w @nivaran/web -- --host 127.0.0.1 --port 5179', url: 'http://127.0.0.1:5179/review.html', env },
    { command: 'npm run start', url: 'http://127.0.0.1:3173' + routes.health.path, env },
    { command: 'npm run preview -w @nivaran/web -- --host 127.0.0.1 --port 4173', url: baseURL, env },
  ],
})
