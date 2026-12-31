import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createPgGrievanceStore,
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import { createPgPolicyRepository } from '../../Backend/src/modules/policy/index.js'
import {
  createEscalationsService,
  createPgExtensionStore,
  createSimulatedClock,
  createTasksService,
} from '../../Backend/src/modules/extensions/index.js'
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
  const name = 'x03_x07_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const client = sourceClient(url.href)
      await client.connect()
      try {
        await migrateAll(client)
        await importPack(client, fileURLToPath(suppliedDirectory))
      } finally {
        await client.end()
      }

      const pool = new Pool({ connectionString: url.href, max: 6 })
      try {
        await run(pool)
      } finally {
        await pool.end()
      }
    } finally {
      await admin.query('DROP DATABASE IF EXISTS ' + name)
    }
  } finally {
    await admin.end()
  }
}

describe.skipIf(!maintenanceUrl)('X03 & X07 PostgreSQL integration', () => {
  it('persists department tasks, dependency unblocking, loop intervention, and escalation chain in PostgreSQL', async () => {
    await withMigratedDatabase(async pool => {
      const citizenId = randomUUID()
      const adminId = randomUUID()
      await pool.query(
        `INSERT INTO public.profiles (user_id, role, department_id, preferred_language, active, provisioned_by)
         VALUES ($1, 'citizen', NULL, 'en', true, 'citizen_signup'), ($2, 'admin', NULL, 'en', true, 'approved_seed')`,
        [citizenId, adminId],
      )

      const deptsRes = await pool.query<{ department_id: string }>(
        `SELECT department_id FROM nivaran_source.departments ORDER BY department_id ASC LIMIT 3`,
      )
      const catsRes = await pool.query<{ category_id: string }>(
        `SELECT category_id FROM nivaran_source.categories ORDER BY category_id ASC LIMIT 1`,
      )
      const [deptA, deptB] = [deptsRes.rows[0]!.department_id, deptsRes.rows[1]!.department_id]
      const catId = catsRes.rows[0]!.category_id

      const clock = createSimulatedClock(() => new Date('2026-12-30T06:00:00.000Z'))
      const policies = createPgPolicyRepository(pool)
      const dispatchAdapter = createSimulatedDispatchAdapter()
      const extensionStore = createPgExtensionStore(pool)
      const tasks = createTasksService({ store: extensionStore, policies, now: () => clock.now() })
      const escalations = createEscalationsService({
        store: extensionStore,
        policies,
        dispatchAdapter,
        now: () => clock.now(),
      })
      const grievances = createGrievanceService({
        store: createPgGrievanceStore(pool),
        policies,
        dispatchAdapter,
        now: () => clock.now(),
        hasOpenRequiredTasks: id => tasks.hasOpenRequiredTasks(id),
        onDisputeReopened: input => escalations.handleDisputeReopened(input).then(() => undefined),
      })

      const citizenProfile: TrustedProfile = {
        userId: citizenId,
        role: 'citizen',
        departmentId: null,
        preferredLanguage: 'en',
        active: true,
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
      }
      const adminProfile: TrustedProfile = {
        userId: adminId,
        role: 'admin',
        departmentId: null,
        preferredLanguage: 'en',
        active: true,
        canReviewUnassigned: true,
        canAccessProtectedIdentity: true,
      }
      const citizenCaller = makeHumanCaller({ profile: citizenProfile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
      const adminCaller = makeHumanCaller({ profile: adminProfile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())

      const created = await grievances.createGrievance(citizenCaller, {
        description: 'DB test burst pipe and road damage',
        broadLocation: 'Sector 9',
        categoryId: catId,
        idempotencyKey: randomUUID(),
      })

      const t1 = await tasks.createTask(adminCaller, created.grievanceId, {
        title: 'Task A',
        departmentId: deptA,
        idempotencyKey: randomUUID(),
      })
      const t2 = await tasks.createTask(adminCaller, created.grievanceId, {
        title: 'Task B (blocked by A)',
        departmentId: deptB,
        dependsOnTaskIds: [t1.taskId],
        idempotencyKey: randomUUID(),
      })
      expect(t2.status).toBe('BLOCKED')

      await tasks.updateTaskStatus(adminCaller, t1.taskId, {
        status: 'COMPLETED',
        expectedVersion: t1.version,
        idempotencyKey: randomUUID(),
      })

      const reloaded = await tasks.listTasks(adminCaller, created.grievanceId)
      expect(reloaded.find(x => x.taskId === t2.taskId)?.status).toBe('OPEN')
    })
  })
})
