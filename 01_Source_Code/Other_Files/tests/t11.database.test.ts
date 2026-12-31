import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import { makeHumanCaller } from '../../Backend/src/modules/grievances/index.js'
import { createPgPolicyRepository } from '../../Backend/src/modules/policy/index.js'
import {
  ESTIMATE_LABEL,
  SLA_ADVISORY_LOCK_KEY,
  createPgSlaStore,
  createSlaService,
} from '../../Backend/src/modules/sla/index.js'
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
  const name = 't11_test_' + randomUUID().replaceAll('-', '')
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
      await admin.query('DROP DATABASE ' + name)
    }
  } finally {
    await admin.end()
  }
}

describe.skipIf(!maintenanceUrl)('T11 real PostgreSQL integration', () => {
  it('enforces RLS, advisory lock overlap prevention, historical stats, deduped escalation receipts, and ack idempotency', async () => {
    await withMigratedDatabase(async pool => {
      // RLS must be enabled on public.sla_alerts
      const rlsRes = await pool.query<{ rowsecurity: boolean }>(
        `SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'sla_alerts'`,
      )
      expect(rlsRes.rows[0]?.rowsecurity).toBe(true)

      const catRes = await pool.query<{
        category_id: string
        responsible_department_id: string
        sla_days: number
        policy_version: string
      }>(
        `SELECT category_id, responsible_department_id, sla_days, policy_version
         FROM nivaran_source.categories
         WHERE category_id = 'C003'`,
      )
      const cat = catRes.rows[0]!

      const citizenId = randomUUID()
      const officerId = randomUUID()
      await pool.query(
        `INSERT INTO public.profiles (user_id, role, department_id, active, preferred_language, provisioned_by)
         VALUES ($1, 'citizen', NULL, true, 'en', 'citizen_signup'),
                ($2, 'officer', $3, true, 'en', 'approved_seed')`,
        [citizenId, officerId, cat.responsible_department_id],
      )

      const gId = randomUUID()
      const originalDueAt = '2026-12-04T00:00:00.000Z'
      await pool.query(
        `INSERT INTO public.grievances (
           grievance_id, reference, citizen_id, category_id, department_id,
           broad_location, description, priority, policy_version, policy_snapshot,
           status, due_at, submitted_at, updated_at
         )
         VALUES ($1, 'GRV-T11-DB-1', $2, $3, $4, 'Nanded, Market Square',
                 'Major pipeline leakage', 'HIGH', $5, $6::jsonb,
                 'IN_PROGRESS', $7, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
        [
          gId,
          citizenId,
          cat.category_id,
          cat.responsible_department_id,
          cat.policy_version,
          JSON.stringify({
            categoryId: cat.category_id,
            responsibleDepartmentId: cat.responsible_department_id,
            defaultAssignee: 'Demo Officer',
            slaDays: cat.sla_days,
            defaultPriority: 'HIGH',
            sensitive: false,
            identityHiding: false,
            autoResolutionAllowed: true,
            policyVersion: cat.policy_version,
          }),
          originalDueAt,
        ],
      )

      const store = createPgSlaStore(pool)
      const policies = createPgPolicyRepository(pool)
      const sla = createSlaService({
        store,
        policies,
        dispatchAdapter: createSimulatedDispatchAdapter({ now: () => new Date('2026-12-05T00:00:00.000Z') }),
        now: () => new Date('2026-12-05T00:00:00.000Z'), // overdue
      })

      // Historical completions loaded from imported 800-row organizer CSV
      const evalRes = await sla.evaluateGrievanceSla(gId)
      expect(evalRes.estimateLabel).toBe(ESTIMATE_LABEL)
      expect(evalRes.historical.sampleSize).toBeGreaterThan(0)
      expect(evalRes.alerts.some(a => a.kind === 'OVERDUE')).toBe(true)

      // Advisory lock blocks overlapping second scanner
      const lockCheck = await store.withAdvisoryLock(SLA_ADVISORY_LOCK_KEY, async () => {
        const overlapping = await sla.scanOnce()
        expect(overlapping.skipped).toBe(true)
        expect(overlapping.skipReason).toBe('LOCK_HELD')
      })
      expect(lockCheck.acquired).toBe(true)

      // Real scan creates exactly one alert, one ESCALATION work order, and one notification
      const scan1 = await sla.scanOnce()
      expect(scan1.createdAlertCount).toBe(1)
      expect(scan1.escalationCompletedCount).toBe(1)

      const scan2 = await sla.scanOnce()
      expect(scan2.createdAlertCount).toBe(0)
      expect(scan2.deduplicatedAlertCount).toBe(1)

      const woCount = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM public.work_orders WHERE grievance_id = $1 AND action = 'ESCALATION'`,
        [gId],
      )
      expect(woCount.rows[0]!.count).toBe(1)

      const notifCount = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM public.notifications WHERE grievance_id = $1 AND key = 'grievance.escalated'`,
        [gId],
      )
      expect(notifCount.rows[0]!.count).toBe(1)

      // Original due_at remains untouched
      const gRow = await pool.query<{ due_at: Date }>('SELECT due_at FROM public.grievances WHERE grievance_id = $1', [gId])
      expect(gRow.rows[0]!.due_at.toISOString()).toBe(originalDueAt)

      // Officer acknowledge with idempotency
      const officerProfile: TrustedProfile = {
        userId: officerId,
        role: 'officer',
        departmentId: cat.responsible_department_id,
        active: true,
        preferredLanguage: 'en',
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
      }
      const caller = makeHumanCaller({ profile: officerProfile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
      const alert = scan1.createdAlerts[0]!
      const ackKey = randomUUID()
      const acked = await sla.acknowledgeAlert(caller, alert.alertId, {
        expectedVersion: alert.version,
        idempotencyKey: ackKey,
      })
      expect(acked.status).toBe('ACKNOWLEDGED')
      const replayed = await sla.acknowledgeAlert(caller, alert.alertId, {
        expectedVersion: alert.version,
        idempotencyKey: ackKey,
      })
      expect(replayed.version).toBe(acked.version)
    })
  })
})
