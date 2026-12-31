import { Resolver } from 'node:dns/promises'
import { Pool } from 'pg'
import { databaseCA, type Settings } from '../config/env.js'

export async function resolveDevDatabaseHost(config: Settings): Promise<string | undefined> {
  if (config.NODE_ENV !== 'development' || !config.DATABASE_URL) return undefined
  try {
    const hostname = new URL(config.DATABASE_URL).hostname
    if (!hostname || hostname === 'localhost' || /^(\d+\.){3}\d+$/.test(hostname)) return undefined
    const resolver = new Resolver()
    resolver.setServers(['1.1.1.1', '8.8.8.8'])
    const ips = await resolver.resolve4(hostname)
    return ips[0]
  } catch {
    return undefined
  }
}

export function connectDatabase(config: Settings, resolvedHost?: string) {
  if (!config.DATABASE_URL) return undefined
  const ca = databaseCA(config)
  const originalHost = new URL(config.DATABASE_URL).hostname
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ...(resolvedHost && { host: resolvedHost }),
    ssl: {
      rejectUnauthorized: true,
      ...(resolvedHost && { servername: originalHost }),
      ...(ca && { ca }),
    },
    max: config.DATABASE_POOL_MAX,
    idleTimeoutMillis: 60000,
    connectionTimeoutMillis: 15000,
    query_timeout: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    allowExitOnIdle: true,
  })
  // Attach an error listener once to the pool and EVERY physical client (tracked via WeakSet)
  // because pg-pool attaches its own idle error listener during 'connect' (so listenerCount > 0)
  // and removes it when the client is acquired for a query. Without our own listener, a transient
  // upstream TLS reset (ECONNRESET from Supabase/PgBouncer) crashes the Node.js process.
  const onClientError = (err: Error) => {
    const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN'
    console.warn('Database client connection reset', { code })
  }
  const guardedClients = new WeakSet<object>()
  const guardClient = (client: { on: (event: 'error', listener: (err: Error) => void) => unknown }) => {
    if (!guardedClients.has(client)) {
      guardedClients.add(client)
      client.on('error', onClientError)
    }
  }
  pool.on('error', onClientError)
  pool.on('connect', guardClient)
  pool.on('acquire', guardClient)
  return {
    pool,
    async check() {
      await pool.query('SELECT 1')
    },
    close: () => pool.end(),
  }
}
