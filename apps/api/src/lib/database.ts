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
    connectionTimeoutMillis: 3000,
    query_timeout: 3000,
    allowExitOnIdle: true,
  })
  pool.on('error', () => console.warn('Database connection lost'))
  return {
    pool,
    async check() {
      await pool.query('SELECT 1')
    },
    close: () => pool.end(),
  }
}
