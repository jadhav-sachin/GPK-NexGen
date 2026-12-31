import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { createFallbackIntakeExtractor } from '../../Backend/src/ai/intake/index.js'
import { createPgProfileRepository, toHumanActor, type TrustedPrincipal } from '../../Backend/src/modules/auth/index.js'
import { importPack } from '../../Backend/src/modules/data/import.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import { createGrievanceService, createPgGrievanceStore } from '../../Backend/src/modules/grievances/index.js'
import { createIntakeService, createPgConversationStore } from '../../Backend/src/modules/intake/index.js'
import { createPgPolicyRepository } from '../../Backend/src/modules/policy/index.js'
import { migrateAll, sourceClient } from '../scripts/import/database.js'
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
  const name = 't05a_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const client = sourceClient(url.href)
      await client.connect()
      try {
        const firstRun = await migrateAll(client)
        expect(firstRun.applied.length).toBeGreaterThanOrEqual(4)
        const secondRun = await migrateAll(client)
        expect(secondRun.applied).toEqual([])
        expect(secondRun.skipped).toEqual(firstRun.applied)
        await importPack(client, fileURLToPath(suppliedDirectory))
      } finally {
        await client.end()
      }
      const pool = new Pool({ connectionString: url.href, max: 4 })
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

describe.skipIf(!maintenanceUrl)('T05a real PostgreSQL intake & confirm delegation', () => {
  it('stores drafts separately from grievances until confirmed and creates exactly one row on replay', async () => {
    await withMigratedDatabase(async pool => {
      const profiles = createPgProfileRepository(pool)
      const policies = createPgPolicyRepository(pool)
      const grievanceStore = createPgGrievanceStore(pool)
      const grievances = createGrievanceService({
        store: grievanceStore,
        policies,
        dispatchAdapter: createSimulatedDispatchAdapter(),
      })
      const intake = createIntakeService({
        store: createPgConversationStore(pool),
        policies,
        grievances,
        extractor: createFallbackIntakeExtractor(),
      })

      const profile = await profiles.provisionCitizen(randomUUID(), 'mr')
      const principal: TrustedPrincipal = { profile, expiresAt: new Date(Date.now() + 600_000).toISOString() }
      const caller = { kind: 'human' as const, principal, actor: toHumanActor(principal), requestId: randomUUID() }

      const { conversationId } = await intake.startConversation(caller, { language: 'mr', idempotencyKey: randomUUID() })
      const reply = await intake.postMessage(caller, conversationId, {
        text: 'बागेजवळचा नळ गळतोय',
        source: 'transcript',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      })
      expect(reply.draftVersion).toBe(2)

      // Zero grievances before confirmation
      const preCount = await pool.query<{ count: string }>('SELECT count(*) AS count FROM public.grievances')
      expect(Number(preCount.rows[0]!.count)).toBe(0)

      const key = randomUUID()
      const first = await intake.confirmDraft(caller, conversationId, { draftVersion: 2, idempotencyKey: key })
      const second = await intake.confirmDraft(caller, conversationId, { draftVersion: 2, idempotencyKey: key })
      expect(second).toEqual(first)

      const postCount = await pool.query<{ count: string }>('SELECT count(*) AS count FROM public.grievances')
      expect(Number(postCount.rows[0]!.count)).toBe(1)

      // Stale draft confirm on a fresh conversation leaves ZERO orphan grievances (single atomic tx).
      const conv2 = await intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
      await intake.postMessage(caller, conv2.conversationId, {
        text: 'Leaking pipe near park',
        source: 'text',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      })
      await expect(
        intake.confirmDraft(caller, conv2.conversationId, { draftVersion: 1, idempotencyKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const finalCount = await pool.query<{ count: string }>('SELECT count(*) AS count FROM public.grievances')
      expect(Number(finalCount.rows[0]!.count)).toBe(1)

      // Verify pending extraction_confidence migration: CHECK constraint, store hydration, and editDraft clear.
      const convStore = createPgConversationStore(pool)
      const before = await convStore.getConversation(conv2.conversationId)
      expect(before?.extractionConfidence).toBeNull()
      await expect(
        pool.query('UPDATE public.conversations SET extraction_confidence = 1.5 WHERE conversation_id = $1', [conv2.conversationId]),
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        pool.query('UPDATE public.conversations SET extraction_confidence = -0.1 WHERE conversation_id = $1', [conv2.conversationId]),
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        pool.query(`UPDATE public.conversations SET extraction_confidence = 'NaN'::double precision WHERE conversation_id = $1`, [conv2.conversationId]),
      ).rejects.toMatchObject({ code: '23514' })
      await pool.query('UPDATE public.conversations SET extraction_confidence = 0.91 WHERE conversation_id = $1', [conv2.conversationId])
      const withConf = await convStore.getConversation(conv2.conversationId)
      expect(withConf?.extractionConfidence).toBe(0.91)
      await intake.editDraft(caller, conv2.conversationId, {
        expectedVersion: withConf!.draftVersion,
        idempotencyKey: randomUUID(),
        draft: withConf!.draft,
      })
      const afterEdit = await convStore.getConversation(conv2.conversationId)
      expect(afterEdit?.extractionConfidence).toBeNull()
    })
  }, 60000)
})
