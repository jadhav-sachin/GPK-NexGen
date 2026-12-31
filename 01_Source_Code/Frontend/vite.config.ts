import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const APPROVED_TRACE_URL_RE =
  /^https:\/\/cloud\.langfuse\.com\/(?:trace\/[0-9a-f]{32}|project\/[A-Za-z0-9_-]{8,64}\/traces\/[0-9a-f]{32})$/

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('../Other_Files/', import.meta.url))
  const env = loadEnv('development', root, ['PORT', 'WEB_ORIGIN'])
  const publicEnv = loadEnv(mode, root, ['VITE_PUBLIC_TRACE_URL'])
  const rawPublicTraceUrl = (process.env.VITE_PUBLIC_TRACE_URL ?? publicEnv.VITE_PUBLIC_TRACE_URL ?? '').trim()
  const safePublicTraceUrl = APPROVED_TRACE_URL_RE.test(rawPublicTraceUrl) ? rawPublicTraceUrl : ''
  const port = Number(process.env.PORT ?? env.PORT ?? 3000)
  const rawOrigin = process.env.WEB_ORIGIN ?? env.WEB_ORIGIN ?? 'http://localhost:5173'
  if (!URL.canParse(rawOrigin)) throw new Error('Invalid WEB_ORIGIN')
  const origin = new URL(rawOrigin)
  const proxy = { '/api': { target: 'http://127.0.0.1:' + port } }
  return {
    plugins: [react(), tailwindcss()],
    envDir: false as const,
    envPrefix: [],
    define: {
      'import.meta.env.VITE_PUBLIC_TRACE_URL': JSON.stringify(safePublicTraceUrl),
    },
    server: {
      port: Number(origin.port || 5173), strictPort: true, proxy,
      // Vite's workspace default would also expose server code and source datasets.
      fs: {
        strict: true,
        allow: [resolve(root, '../Frontend'), resolve(root, 'packages/contracts/dist'), resolve(root, 'node_modules'), resolve(root, '../Frontend/node_modules')],
      },
    },
    preview: { strictPort: true, proxy },
  }
})
