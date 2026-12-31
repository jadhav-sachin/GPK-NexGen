import { Pool } from 'pg'
import { databaseCA, type Settings } from '../config/env.js'

export function connectDatabase(config: Settings) {
  if (!config.DATABASE_URL) return undefined
  const ca = databaseCA(config)
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ssl: { rejectUnauthorized: true, ...(ca && { ca }) },
    max: config.DATABASE_POOL_MAX,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    allowExitOnIdle: true,
  })
  // Attach an error listener to both the pool and every physical client so a transient
  // upstream TLS reset (ECONNRESET from Supabase/PgBouncer) on a checked-out client
  // rejects the active query gracefully instead of crashing the Node.js process.
  const onClientError = (err: Error) => {
    const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN'
    console.warn('Database client connection reset', { code })
  }
  pool.on('error', onClientError)
  pool.on('connect', client => {
    if (client.listenerCount('error') === 0) {
      client.on('error', onClientError)
    }
  })
  return {
    pool,
    async check() {
      await pool.query('SELECT 1')
    },
    close: () => pool.end(),
  }
}
