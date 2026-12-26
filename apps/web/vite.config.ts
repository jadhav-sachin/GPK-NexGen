import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(() => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const env = loadEnv('development', root, ['PORT', 'WEB_ORIGIN'])
  const port = Number(process.env.PORT ?? env.PORT ?? 3000)
  const rawOrigin = process.env.WEB_ORIGIN ?? env.WEB_ORIGIN ?? 'http://localhost:5173'
  if (!URL.canParse(rawOrigin)) throw new Error('Invalid WEB_ORIGIN')
  const origin = new URL(rawOrigin)
  const proxy = { '/api': { target: 'http://127.0.0.1:' + port } }
  return {
    plugins: [react(), tailwindcss()],
    envDir: false as const,
    envPrefix: [],
    server: {
      port: Number(origin.port || 5173), strictPort: true, proxy,
      // Vite's workspace default would also expose server code and source datasets.
      fs: {
        strict: true,
        allow: ['apps/web', 'packages/contracts/dist', 'node_modules'].map(dir => resolve(root, dir)),
      },
    },
    preview: { strictPort: true, proxy },
  }
})
