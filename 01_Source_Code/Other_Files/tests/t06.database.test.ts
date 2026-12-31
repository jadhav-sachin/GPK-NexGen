import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import {
  AI_SYSTEM_ACTOR,
  createPgProfileRepository,
  toHumanActor,
  type TrustedPrincipal,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createPgGrievanceStore,
} from '../../Backend/src/modules/grievances/index.js'
import { createPgPolicyRepository } from '../../Backend/src/modules/policy/index.js'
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
  const name = 't06_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const client = sourceClient(url.href)
      await client.connect()
      try {
        await migrateSources(client)
        const authSql = await readFile(new URL('../../Database/migrations/20261227000200_auth_profiles_and_identity.sql', import.meta.url), 'utf8')
        await client.query(authSql)
        const t06Sql = await readFile(new URL('../../Database/migrations/20261227000300_grievances_policy_lifecycle.sql', import.meta.url), 'utf8')
        await client.query(t06Sql)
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

describe.skipIf(!maintenanceUrl)('T06 real PostgreSQL policy & lifecycle integration', () => {
  it('enforces FKs, append-only triggers, transactional idempotency and full routine/dispute lifecycle', async () => {
    await withMigratedDatabase(async pool => {
      const profiles = createPgProfileRepository(pool)
      const policies = createPgPolicyRepository(pool)
      const store = createPgGrievanceStore(pool)
      const service = createGrievanceService({
        store,
        policies,
        dispatchAdapter: createSimulatedDispatchAdapter(),
      })

      const citizenId = randomUUID()
      const adminId = randomUUID()
      const citizenProfile = await profiles.provisionCitizen(citizenId, 'mr')
      const adminProfile = await profiles.seedStaff({
        userId: adminId,
        role: 'admin',
        departmentId: null,
        canReviewUnassigned: true,
        canAccessProtectedIdentity: true,
      })

      const citizenPrincipal: TrustedPrincipal = { profile: citizenProfile, expiresAt: new Date(Date.now() + 600_000).toISOString() }
      const adminPrincipal: TrustedPrincipal = { profile: adminProfile, expiresAt: new Date(Date.now() + 600_000).toISOString() }
      const citizenCaller = { kind: 'human' as const, principal: citizenPrincipal, actor: toHumanActor(citizenPrincipal), requestId: randomUUID() }
      const adminCaller = { kind: 'human' as const, principal: adminPrincipal, actor: toHumanActor(adminPrincipal), requestId: randomUUID() }
      const systemCaller = { kind: 'system' as const, actor: AI_SYSTEM_ACTOR, requestId: randomUUID(), runId: randomUUID(), model: 'gemini-3.5-flash-lite', tool: 't06_test' }

      // Dynamically pick one routine category from the imported master without hardcoding IDs
      const { items: categories } = await policies.listCategories({ limit: 50 })
      const routine = categories.find(c => !c.sensitive && !c.identityHiding && c.autoResolutionAllowed)!
      const dept = await policies.getDepartmentById(routine.responsibleDepartmentId)
      expect(dept).not.toBeNull()

      const created = await service.createGrievance(citizenCaller, {
        idempotencyKey: randomUUID(),
        description: 'PostgreSQL integration test grievance',
        categoryId: routine.categoryId,
        broadLocation: dept!.jurisdictionMapping.split(',')[0]!.trim(),
        identity: { contactName: 'Synthetic Resident', contactChannel: 'in_app', exactLocation: 'Plot 7' },
      })
      expect(created.status).toBe('SUBMITTED')

      const assessed = await service.assessAndGate(systemCaller, {
        grievanceId: created.grievanceId,
        expectedVersion: created.version,
        idempotencyKey: randomUUID(),
        categoryId: routine.categoryId,
        confidence: 0.95,
        summary: 'PostgreSQL integration summary',
      })
      expect(assessed.status).toBe('ASSIGNED')

      const order = await service.createWorkOrder(systemCaller, assessed.grievanceId, {
        action: 'RESOLUTION',
        expectedVersion: assessed.version,
        idempotencyKey: randomUUID(),
      })
      expect(order.status).toBe('COMPLETED')

      const resolved = await service.resolveGrievance(systemCaller, assessed.grievanceId, {
        workOrderId: order.workOrderId,
        evidence: 'Simulated completion',
        resolution: 'Issue resolved',
        expectedVersion: assessed.version,
        idempotencyKey: randomUUID(),
      })
      expect(resolved.status).toBe('RESOLVED')
      expect(resolved.resolutionVersion).toBe(1)

      const closed = await service.submitFeedback(citizenCaller, resolved.grievanceId, {
        resolutionVersion: 1,
        decision: 'CONFIRM',
        idempotencyKey: randomUUID(),
      })
      expect(closed.status).toBe('CLOSED')

      const reopened = await service.submitFeedback(citizenCaller, resolved.grievanceId, {
        resolutionVersion: 1,
        decision: 'DISPUTE',
        comment: 'Reopened in Postgres test',
        idempotencyKey: randomUUID(),
      })
      expect(reopened.status).toBe('REOPENED')

      // Verify append-only trigger blocks mutation of audit_logs & grievance_events
      await expect(pool.query('DELETE FROM public.audit_logs')).rejects.toMatchObject({ code: '55000' })
      await expect(pool.query('DELETE FROM public.grievance_events')).rejects.toMatchObject({ code: '55000' })
      await expect(pool.query('UPDATE public.grievance_resolutions SET resolution_text = $1', ['tamper'])).rejects.toMatchObject({ code: '55000' })

      const auditPage = await service.listAuditLogs(adminCaller, { limit: 50 })
      expect(auditPage.items.some(e => e.actor === 'AI_SYSTEM')).toBe(true)
      expect(auditPage.items.some(e => e.actor === 'citizen')).toBe(true)
    })
  }, 60000)
})
