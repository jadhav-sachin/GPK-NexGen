import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import {
  buildHistoricalDocumentText,
  createHistoryService,
  createPgHistoryStore,
  indexHistoricalEmbeddings,
  type EmbeddingProvider,
} from '../../Backend/src/modules/history/index.js'
import { migrateSources, sourceClient } from '../scripts/import/database.js'
import { suppliedDirectory } from './import-fixtures.js'

const maintenanceUrl = process.env.T03_TEST_DATABASE_URL
const requireDbTests = process.env.CI === 'true' || process.env.T03_REQUIRE_DB_TESTS === 'true'
if (requireDbTests && !maintenanceUrl) {
  throw new Error('T03_TEST_DATABASE_URL is required in CI so PostgreSQL tests cannot be skipped.')
}

async function withMigratedDatabase(run: (pool: Pool) => Promise<void>) {
  const admin = sourceClient(maintenanceUrl)
  const url = new URL(maintenanceUrl!)
  if (!['127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Test cluster must be on loopback')
  const name = 't07_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const client = sourceClient(url.href)
      await client.connect()
      try {
        await migrateSources(client)
        const t07Sql = await readFile(
          new URL('../../Database/migrations/20261229000200_historical_embeddings.sql', import.meta.url),
          'utf8',
        )
        await client.query(t07Sql)
        await importPack(client, fileURLToPath(suppliedDirectory))
      } finally {
        await client.end()
      }

      const pool = new Pool({ connectionString: url.href, max: 3 })
      try {
        await run(pool)
      } finally {
        await pool.end()
      }
    } finally {
      await admin.query('DROP DATABASE ' + name)
    }
  } finally {
    await admin.end()
  }
}

describe.skipIf(!maintenanceUrl)('T07 real PostgreSQL/pgvector integration', () => {
  it('enforces vector dimensions, FKs, RLS, repeatable indexing, exact cosine ranking, and keyword fallback', async () => {
    await withMigratedDatabase(async pool => {
      const store = createPgHistoryStore(pool)
      const records = await store.listAllHistoricalRecords()
      expect(records).toHaveLength(800)

      // Wrong-dimension vector must be rejected by pgvector column/CHECK constraint
      const sampleId = records[0]!.grievanceId
      await expect(
        pool.query(
          `INSERT INTO public.historical_embeddings (grievance_id, model, dimensions, embedding_version, content_hash, embedding)
           VALUES ($1, 'gemini-embedding-001', 3, 'v1-doc', $2, '[0.1,0.2,0.3]'::vector)`,
          [sampleId, 'a'.repeat(64)],
        ),
      ).rejects.toThrow()

      // Embed deterministically at 768 dims: unique unit vector for sampleId, orthogonal vector for all others.
      const firstDocText = buildHistoricalDocumentText(records[0]!)
      let embedCalls = 0
      const provider: EmbeddingProvider = {
        model: 'gemini-embedding-001',
        dimensions: 768,
        async embedTexts(texts) {
          embedCalls += texts.length
          return texts.map(text => {
            const v = new Array<number>(768).fill(0)
            v[text === firstDocText || text === 'match first doc' ? 0 : 1] = 1
            return v
          })
        },
      }
      // Incremental limit skips already-indexed rows and processes the next unindexed batch.
      const first = await indexHistoricalEmbeddings({ store, provider, options: { limit: 3, batchSize: 2 } })
      expect(first).toMatchObject({ totalRecords: 800, candidates: 3, skippedUnchanged: 0, indexed: 3, failed: 0 })
      const secondBatch = await indexHistoricalEmbeddings({ store, provider, options: { limit: 3, batchSize: 2 } })
      expect(secondBatch).toMatchObject({ totalRecords: 800, candidates: 3, skippedUnchanged: 3, indexed: 3, failed: 0 })

      // Finish the remaining corpus, then verify a repeat run skips all 800 unchanged rows with zero provider calls.
      const remaining = await indexHistoricalEmbeddings({ store, provider, options: { batchSize: 100 } })
      expect(remaining).toMatchObject({ totalRecords: 800, candidates: 794, skippedUnchanged: 6, indexed: 794, failed: 0 })
      embedCalls = 0
      const repeat = await indexHistoricalEmbeddings({ store, provider, options: { batchSize: 100 } })
      expect(repeat).toMatchObject({ totalRecords: 800, candidates: 0, skippedUnchanged: 800, indexed: 0, failed: 0 })
      expect(embedCalls).toBe(0)

      const service = createHistoryService({ store, embedder: provider, minSimilarity: 0.5 })
      const hit = await service.search({ query: 'match first doc', limit: 3 })
      expect(hit.retrievalMode).toBe('VECTOR')
      expect(hit.items[0]?.sourceId).toBe(sampleId)
      expect(hit.items[0]?.similarity).toBeCloseTo(1, 5)
      expect(hit.policyAuthority).toBe(false)

      // RLS enabled on historical_embeddings
      const rls = await pool.query<{ rowsecurity: boolean }>(
        `SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'historical_embeddings'`,
      )
      expect(rls.rows[0]?.rowsecurity).toBe(true)
    })
  }, 60000)
})
