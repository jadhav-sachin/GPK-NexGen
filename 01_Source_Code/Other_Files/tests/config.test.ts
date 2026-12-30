import { expect, it } from 'vitest'
import { parseSettings } from '../../Backend/src/config/env.js'
import { createClients } from '../../Backend/src/ai/providers/clients.js'
import { createTracing } from '../../Backend/src/ai/tracing/index.js'

it('keeps local startup credential-free and external tracing off', () => {
  const config = parseSettings({})
  expect(config.EMBEDDING_DIMENSIONS).toBe(768)
  expect(config.DATABASE_POOL_MAX).toBe(5)
  expect(createTracing(config)).toBeUndefined()
  expect(createClients(config).gemini).toBeUndefined()
})

it('accepts valid DATABASE_POOL_MAX bounds', () => {
  expect(parseSettings({ DATABASE_POOL_MAX: '1' }).DATABASE_POOL_MAX).toBe(1)
  expect(parseSettings({ DATABASE_POOL_MAX: '5' }).DATABASE_POOL_MAX).toBe(5)
  expect(parseSettings({ DATABASE_POOL_MAX: '20' }).DATABASE_POOL_MAX).toBe(20)
})

it('initializes the SDK boundaries offline with synthetic configuration', () => {
  const config = parseSettings({
    NODE_ENV: 'test', SUPABASE_URL: 'https://isolated.supabase.co',
    SUPABASE_ANON_KEY: 'test-only', GEMINI_API_KEY: 'test-only',
  })
  const clients = createClients(config)
  expect(clients.supabase?.auth).toBeDefined()
  expect(clients.gemini?.models).toBeDefined()
})

it('validates complete production settings without starting any clients', () => {
  const env = {
    NODE_ENV: 'production', WEB_ORIGIN: 'https://web.example.invalid',
    DATABASE_URL: 'postgresql://user:test%40only@db.example.invalid/test',
    SUPABASE_URL: 'https://isolated.supabase.co', SUPABASE_ANON_KEY: 'test-only',
    GEMINI_API_KEY: 'test-only', LANGFUSE_PUBLIC_KEY: 'test-only', LANGFUSE_SECRET_KEY: 'test-only',
  }
  const config = parseSettings(env)
  expect(config.TRACE_EXPORT).toBe(false)
  for (const key of ['WEB_ORIGIN', 'DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY',
    'GEMINI_API_KEY', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY']) {
    expect(() => parseSettings({ ...env, [key]: '' })).toThrow(key)
  }
})

it.each([
  { WEB_ORIGIN: 'private' },
  { PORT: '65536' }, { WEB_ORIGIN: 'https://localhost/path' }, { NODE_ENV: 'production' },
  { DATABASE_URL: 'postgres://user:private@localhost/db?sslmode=disable' },
  { DATABASE_POOL_MAX: '0' }, { DATABASE_POOL_MAX: '-1' }, { DATABASE_POOL_MAX: '1.5' },
  { DATABASE_POOL_MAX: '21' }, { DATABASE_POOL_MAX: 'abc' }, { DATABASE_POOL_MAX: ' 5' },
  { SUPABASE_ANON_KEY: 'private' }, { LANGFUSE_SECRET_KEY: 'private' },
  { VITE_GEMINI_API_KEY: 'private' }, { TRACE_EXPORT: 'true' },
  { EMBEDDING_DIMENSIONS: '1536' }, { GEMINI_MODEL: 'unverified' },
])('rejects invalid configuration without including values', env => {
  expect(() => parseSettings(env)).toThrow(/^Invalid (configuration)|^Unsafe public/)
  expect(() => parseSettings(env)).not.toThrow(/private/)
})
