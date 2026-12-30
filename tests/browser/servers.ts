import { spawn, type ChildProcess } from 'node:child_process'
import { routes } from '@nivaran/contracts'

const envOverrides = {
  NODE_ENV: 'test',
  PORT: '3173',
  TRACE_EXPORT: 'false',
  DATABASE_URL: '',
  DATABASE_CA_FILE: '',
  GEMINI_API_KEY: '',
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  LANGFUSE_PUBLIC_KEY: '',
  LANGFUSE_SECRET_KEY: '',
}

type ServerSpec = {
  readonly name: string
  readonly args: string[]
  readonly url: string
}

const servers: readonly ServerSpec[] = [
  {
    name: 'web-review',
    args: ['node_modules/vite/bin/vite.js', 'apps/web', '--host', '127.0.0.1', '--port', '5179', '--bypass-lock'],
    url: 'http://127.0.0.1:5179/review.html',
  },
  {
    name: 'api',
    args: ['apps/api/dist/server.js'],
    url: 'http://127.0.0.1:3173' + routes.health.path,
  },
  {
    name: 'web-preview',
    args: ['node_modules/vite/bin/vite.js', 'preview', 'apps/web', '--host', '127.0.0.1', '--port', '4173'],
    url: 'http://127.0.0.1:4173/',
  },
]

async function waitForUrl(spec: ServerSpec, child: ChildProcess, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`E2E server "${spec.name}" exited early with code ${child.exitCode}`)
    }
    try {
      const response = await fetch(spec.url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch {
      // Server still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw new Error(`Timed out waiting for E2E server "${spec.name}" at ${spec.url}`)
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) return
  const exited = new Promise<void>(resolve => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* Already exited. */ }
      resolve()
    }, 3000)
    timer.unref()
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  try {
    child.kill()
  } catch {
    return
  }
  await exited
}

export default async function globalSetup() {
  const children: ChildProcess[] = []
  try {
    for (const spec of servers) {
      // Spawn node directly with ignored stdio so Windows teardown never hangs on inherited pipes or taskkill.
      const child = spawn(process.execPath, spec.args, {
        env: { ...process.env, ...envOverrides },
        stdio: 'ignore',
        windowsHide: true,
      })
      children.push(child)
      await waitForUrl(spec, child)
    }
  } catch (error) {
    await Promise.allSettled(children.map(stopChild))
    throw error
  }
  return async () => {
    await Promise.allSettled(children.map(stopChild))
  }
}
