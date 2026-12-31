import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { databaseCA, parseSettings } from '../../../Backend/src/config/env.js'
import { ImportError } from '../../../Backend/src/modules/data/csv.js'

const MIGRATION_FILE_RE = /^(\d{14})_[a-z0-9_]+\.sql$/
const MIGRATION_LOCK_KEY = 4815162342

export type MigrationResult = {
  applied: string[]
  skipped: string[]
}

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
  const migration = new URL('../../Database/migrations/20261227000100_organizer_sources.sql', import.meta.url)
  await client.query(await readFile(migration, 'utf8'))
}

function stripEdgeComments(sql: string): string {
  return sql
    .replace(/^(?:\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/))+/, '')
    .replace(/(?:\s*(?:--[^\n]*|\/\*[\s\S]*?\*\/))+$/, '')
    .trim()
}

export function unwrapSingleTransaction(sql: string, filename: string): string {
  const trimmed = stripEdgeComments(sql.trim())
  const hasBegin = /^BEGIN\s*;/i.test(trimmed)
  const hasCommit = /COMMIT\s*;?\s*$/i.test(trimmed)
  if (!hasBegin && !hasCommit) return trimmed
  if (!hasBegin || !hasCommit) {
    throw new ImportError(`${filename}: unmatched BEGIN/COMMIT wrapper`)
  }
  const inner = trimmed.replace(/^BEGIN\s*;\s*/i, '').replace(/\s*COMMIT\s*;?\s*$/i, '').trim()
  // Ignore SQL comments, string literals, and tagged dollar-quoted PL/pgSQL blocks when checking for stray tx commands.
  const stripped = inner
    .replace(/\$([a-zA-Z0-9_]*)\$[\s\S]*?\$\1\$/g, ' ')
    .replace(/'(?:''|[^'])*'/g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
  if (/(?:^|;)\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(stripped)) {
    throw new ImportError(`${filename}: nested transaction statement is not supported by migration runner`)
  }
  return inner
}

/**
 * Applies all ordered timestamped SQL migrations under Database/migrations/ exactly once.
 * Uses a session advisory lock, SHA-256 checksum verification, and atomic tracking in
 * private schema nivaran_meta.schema_migrations (deny-by-default RLS).
 * If using Supabase CLI `supabase db push` on a hosted project, do not mix both runners on
 * the same database without reconciling applied migration versions first.
 */
export async function migrateAll(
  client: Client,
  directory = fileURLToPath(new URL('../../Database/migrations/', import.meta.url)),
): Promise<MigrationResult> {
  const entries = (await readdir(directory)).filter(name => MIGRATION_FILE_RE.test(name)).sort()
  if (entries.length === 0) {
    throw new ImportError('No timestamped SQL migrations found.')
  }
  const versions = new Set<string>()
  for (const name of entries) {
    const version = MIGRATION_FILE_RE.exec(name)![1]!
    if (versions.has(version)) throw new ImportError(`Duplicate migration timestamp: ${version}`)
    versions.add(version)
  }

  await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_KEY])
  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS nivaran_meta;
      REVOKE ALL ON SCHEMA nivaran_meta FROM PUBLIC;
      CREATE TABLE IF NOT EXISTS nivaran_meta.schema_migrations (
        version text PRIMARY KEY CHECK (version ~ '^[0-9]{14}$'),
        filename text NOT NULL UNIQUE,
        sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
        applied_at timestamptz NOT NULL DEFAULT transaction_timestamp()
      );
      REVOKE ALL ON TABLE nivaran_meta.schema_migrations FROM PUBLIC;
      ALTER TABLE nivaran_meta.schema_migrations ENABLE ROW LEVEL SECURITY;
    `)

    const existingRows = await client.query<{ version: string; filename: string; sha256: string }>(
      'SELECT version, filename, sha256 FROM nivaran_meta.schema_migrations ORDER BY version ASC',
    )
    const appliedMap = new Map(existingRows.rows.map(r => [r.version, r]))
    const applied: string[] = []
    const skipped: string[] = []

    for (const filename of entries) {
      const version = MIGRATION_FILE_RE.exec(filename)![1]!
      const rawSql = await readFile(join(directory, filename), 'utf8')
      const normalized = rawSql.replace(/\r\n/g, '\n')
      const sha256 = createHash('sha256').update(normalized, 'utf8').digest('hex')
      const prev = appliedMap.get(version)
      if (prev) {
        if (prev.filename !== filename || prev.sha256 !== sha256) {
          throw new ImportError(
            `Applied migration checksum/filename mismatch for ${filename}. Use a new forward migration instead of editing applied files.`,
          )
        }
        skipped.push(filename)
        continue
      }

      const bodySql = unwrapSingleTransaction(normalized, filename)
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      try {
        await client.query(bodySql)
        await client.query(
          `INSERT INTO nivaran_meta.schema_migrations (version, filename, sha256)
           VALUES ($1, $2, $3)`,
          [version, filename, sha256],
        )
        await client.query('COMMIT')
        applied.push(filename)
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }

    return { applied, skipped }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_KEY]).catch(() => undefined)
  }
}
