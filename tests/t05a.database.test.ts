import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { createFallbackIntakeExtractor } from '../apps/api/src/ai/intake/index.js'
import { createPgProfileRepository, toHumanActor, type TrustedPrincipal } from '../apps/api/src/modules/auth/index.js'
import { importPack } from '../apps/api/src/modules/data/import.js'
import { createSimulatedDispatchAdapter } from '../apps/api/src/modules/dispatch/index.js'
import { createGrievanceService, createPgGrievanceStore } from '../apps/api/src/modules/grievances/index.js'
import { createIntakeService, createPgConversationStore } from '../apps/api/src/modules/intake/index.js'
import { createPgPolicyRepository } from '../apps/api/src/modules/policy/index.js'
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
  const name = 't05a_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const client = sourceClient(url.href)
      await client.connect()
      try {
        await migrateSources(client)
        for (const file of [
          '../supabase/migrations/20261227000200_auth_profiles_and_identity.sql',
          '../supabase/migrations/20261227000300_grievances_policy_lifecycle.sql',
          '../supabase/migrations/20261227000400_intake_conversations.sql',
        ]) {
          await client.query(await readFile(new URL(file, import.meta.url), 'utf8'))
        }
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
    })
  }, 60000)
})
