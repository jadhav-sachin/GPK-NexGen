import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const root = fileURLToPath(new URL('../../../Other_Files/', import.meta.url))
const credential = z.string().trim().min(1)
const origin = z.url().refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.origin === value && ['http:', 'https:'].includes(url.protocol)
})
const databaseUrl = z.string().refine(value => {
  try {
    const url = new URL(value)
    // SSL options in a connection string can override pg's CA and verification settings.
    return ['postgresql:', 'postgres:'].includes(url.protocol) &&
      !!url.hostname && !!url.username && !!decodeURIComponent(url.password) &&
      url.pathname.length > 1 && !url.search && !url.hash && !/\s/.test(value)
  } catch { return false }
})

const settings = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_ORIGIN: origin.default('http://localhost:5173'),
  DATABASE_URL: databaseUrl.optional(),
  DATABASE_CA_FILE: credential.optional(),
  DATABASE_POOL_MAX: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().min(1).max(20)).default(5),
  SUPABASE_URL: z.string().regex(/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/).optional(),
  SUPABASE_ANON_KEY: credential.optional(),
  GEMINI_API_KEY: credential.optional(),
  GEMINI_MODEL: z.literal('gemini-3.5-flash-lite').default('gemini-3.5-flash-lite'),
  EMBEDDING_MODEL: z.literal('gemini-embedding-001').default('gemini-embedding-001'),
  EMBEDDING_DIMENSIONS: z.coerce.number().pipe(z.literal(768)).default(768),
  LANGFUSE_BASE_URL: z.literal('https://cloud.langfuse.com').default('https://cloud.langfuse.com'),
  LANGFUSE_PUBLIC_KEY: credential.optional(),
  LANGFUSE_SECRET_KEY: credential.optional(),
  AUTH_RECOVERY_EMAIL: z.email().optional(),
  TRACE_EXPORT: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
}).superRefine((value, ctx) => {
  const required = (key: keyof typeof value) => {
    if (!value[key]) ctx.addIssue({ code: 'custom', message: 'Required', path: [key] })
  }
  if (value.SUPABASE_URL || value.SUPABASE_ANON_KEY || value.NODE_ENV === 'production') {
    required('SUPABASE_URL')
    required('SUPABASE_ANON_KEY')
  }
  if (value.LANGFUSE_SECRET_KEY || value.LANGFUSE_PUBLIC_KEY || value.TRACE_EXPORT || value.NODE_ENV === 'production') {
    required('LANGFUSE_PUBLIC_KEY')
    required('LANGFUSE_SECRET_KEY')
  }
  if (value.NODE_ENV === 'production') {
    required('DATABASE_URL')
    required('GEMINI_API_KEY')
    if (!value.WEB_ORIGIN.startsWith('https://')) ctx.addIssue({ code: 'custom', message: 'HTTPS required', path: ['WEB_ORIGIN'] })
  }
})
export type Settings = z.infer<typeof settings>

export function parseSettings(env: NodeJS.ProcessEnv): Settings {
  if (Object.keys(env).some(k => /^VITE_.*(SECRET|PASSWORD|TOKEN|DATABASE|GEMINI|LANGFUSE|SERVICE_ROLE)/.test(k))) {
    throw new Error('Unsafe public configuration')
  }
  const values = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''))
  const result = settings.safeParse(values)
  if (!result.success) {
    const keys = new Set(result.error.issues.map(issue => issue.path[0]))
    throw new Error('Invalid configuration: ' + [...keys].join(', '))
  }
  return result.data
}

export function loadSettings(): Settings {
  const path = resolve(root, '.env')
  const local = !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
  const file = local && existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
  return parseSettings({ ...file, ...process.env })
}

export function databaseCA(config: Settings) {
  const file = resolve(root, config.DATABASE_CA_FILE ?? '.local/supabase.crt')
  if (!existsSync(file)) {
    if (!config.DATABASE_CA_FILE) return undefined
    throw new Error('Invalid configuration: DATABASE_CA_FILE')
  }
  return readFileSync(file, 'utf8')
}
