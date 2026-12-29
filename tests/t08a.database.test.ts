import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import {
  createAssignmentOrchestrator,
  createPgRunStore,
} from '../apps/api/src/ai/workflow/index.js'
import { createFallbackIntakeExtractor } from '../apps/api/src/ai/intake/index.js'
import {
  createPgProfileRepository,
  toHumanActor,
  type TrustedPrincipal,
} from '../apps/api/src/modules/auth/index.js'
import { importPack } from '../apps/api/src/modules/data/import.js'
import { createSimulatedDispatchAdapter } from '../apps/api/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createPgGrievanceStore,
} from '../apps/api/src/modules/grievances/index.js'
import {
  createIntakeService,
  createPgConversationStore,
} from '../apps/api/src/modules/intake/index.js'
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
  const name = 't08a_test_' + randomUUID().replaceAll('-', '')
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
          '../supabase/migrations/20261229000100_agent_runs.sql',
        ]) {
          const sql = await readFile(new URL(file, import.meta.url), 'utf8')
          await client.query(sql)
        }
        await importPack(client, fileURLToPath(suppliedDirectory))
      } finally {
        await client.end()
      }

      const pool = new Pool({ connectionString: url.href, max: 10 })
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

describe.skipIf(!maintenanceUrl)('T08a real PostgreSQL durable runs & competing workers', () => {
  it('commits one grievance, run, and routing receipt across 20 concurrent retries, competing workers, lease recovery, and append-only triggers', async () => {
    await withMigratedDatabase(async pool => {
      const profiles = createPgProfileRepository(pool)
      const policies = createPgPolicyRepository(pool)
      const grievanceStore = createPgGrievanceStore(pool)
      const runs = createPgRunStore(pool)
      const dispatchAdapter = createSimulatedDispatchAdapter()
      const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
      const intake = createIntakeService({
        store: createPgConversationStore(pool),
        policies,
        grievances,
        extractor: createFallbackIntakeExtractor(),
        runs,
        resolveRunCheckpoint: () => ({ confidence: 0.94 }),
      })

      const citizenId = randomUUID()
      const citizenProfile = await profiles.provisionCitizen(citizenId, 'en')
      const citizenPrincipal: TrustedPrincipal = {
        profile: citizenProfile,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }
      const citizenCaller = {
        kind: 'human' as const,
        principal: citizenPrincipal,
        actor: toHumanActor(citizenPrincipal),
        requestId: randomUUID(),
      }

      const { items: categories } = await policies.listCategories({ limit: 50 })
      const routine = categories.find(c => !c.sensitive && !c.identityHiding && c.autoResolutionAllowed)!
      const dept = await policies.getDepartmentById(routine.responsibleDepartmentId)

      const { conversationId } = await intake.startConversation(citizenCaller, {
        language: 'en',
        idempotencyKey: randomUUID(),
      })
      const edited = await intake.editDraft(citizenCaller, conversationId, {
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        draft: {
          description: 'PostgreSQL T08a durable assignment test',
          categoryId: routine.categoryId,
          location: dept!.jurisdictionMapping.split(',')[0]!.trim(),
          urgency: 'HIGH',
        },
      })

      const confirmKey = randomUUID()
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          intake.confirmDraft(citizenCaller, conversationId, {
            draftVersion: edited.draftVersion,
            idempotencyKey: confirmKey,
          }),
        ),
      )
      const first = results[0]!
      for (const r of results) expect(r).toEqual(first)

      expect((await pool.query('SELECT count(*)::int AS c FROM public.grievances')).rows[0]?.c).toBe(1)
      expect((await pool.query('SELECT count(*)::int AS c FROM public.agent_runs')).rows[0]?.c).toBe(1)

      // Competing workers: only one claims the pending run via FOR UPDATE SKIP LOCKED.
      const w1 = createAssignmentOrchestrator({ runs, grievances, policies, leaseOwner: 'worker-1', leaseDurationMs: 10_000 })
      const w2 = createAssignmentOrchestrator({ runs, grievances, policies, leaseOwner: 'worker-2', leaseDurationMs: 10_000 })
      const [o1, o2] = await Promise.all([w1.processNext(), w2.processNext()])
      const nonIdle = [o1, o2].filter(o => o.status !== 'IDLE')
      expect(nonIdle).toHaveLength(1)
      expect(nonIdle[0]).toMatchObject({ status: 'ASSIGNED', runId: first.runId, grievanceId: first.grievanceId })

      expect((await pool.query('SELECT count(*)::int AS c FROM public.work_orders WHERE action = $1', ['ROUTING'])).rows[0]?.c).toBe(1)
      expect((await pool.query('SELECT count(*)::int AS c FROM public.notifications')).rows[0]?.c).toBe(2)

      // Append-only triggers block UPDATE/DELETE on agent_run_events and tool_executions.
      await expect(pool.query('DELETE FROM public.agent_run_events')).rejects.toMatchObject({ code: '55000' })
      await expect(pool.query('DELETE FROM public.tool_executions')).rejects.toMatchObject({ code: '55000' })
      await expect(pool.query('UPDATE public.agent_run_events SET state = $1', ['FAILED'])).rejects.toMatchObject({ code: '55000' })
    })
  }, 60000)
})
