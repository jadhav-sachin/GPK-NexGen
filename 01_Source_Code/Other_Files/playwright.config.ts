import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: 'tests/browser',
  globalSetup: './tests/browser/servers.ts',
  workers: 1,
  use: {
    baseURL,
    ...(process.platform === 'win32' && !process.env.CI ? { channel: 'chrome' } : {}),
  },
})
