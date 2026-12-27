import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { databaseCA, parseSettings } from '../../apps/api/src/config/env.js'
import { ImportError } from '../../apps/api/src/modules/data/csv.js'

export function sourceClient(connectionString: string | undefined) {
  if (!connectionString) throw new ImportError('Supply the isolated database URI in T03_DATABASE_URL.')
  // Use the API's URI validation, including its prohibition on TLS override parameters.
  const settings = parseSettings({ DATABASE_URL: connectionString, DATABASE_CA_FILE: process.env.DATABASE_CA_FILE })
  const host = new URL(connectionString).hostname
  const loopback = host === '127.0.0.1' || host === '[::1]'
  const ca = loopback ? undefined : databaseCA(settings)
  return new Client({
    connectionString,
    ssl: loopback ? false : { rejectUnauthorized: true, ...(ca && { ca }) },
    connectionTimeoutMillis: 5000,
  })
}

export async function migrateSources(client: Client) {
  const migration = new URL('../../supabase/migrations/20261227000100_organizer_sources.sql', import.meta.url)
  await client.query(await readFile(migration, 'utf8'))
}
