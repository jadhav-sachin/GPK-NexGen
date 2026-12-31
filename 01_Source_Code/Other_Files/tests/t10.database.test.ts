import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import { makeHumanCaller } from '../../Backend/src/modules/grievances/index.js'
import type { EmbeddingProvider } from '../../Backend/src/modules/history/index.js'
import { createIncidentService, createPgIncidentStore } from '../../Backend/src/modules/incidents/index.js'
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
  const name = 't10_test_' + randomUUID().replaceAll('-', '')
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

describe.skipIf(!maintenanceUrl)('T10 real PostgreSQL/pgvector integration', () => {
  it('enforces RLS, vector dims, single-confirmed-group index, idempotency, rejection preservation, and untouched grievances', async () => {
    await withMigratedDatabase(async pool => {
      const catRes = await pool.query<{ category_id: string; responsible_department_id: string }>(
        'SELECT category_id, responsible_department_id FROM nivaran_source.categories ORDER BY category_id ASC LIMIT 1',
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

      const g1Id = randomUUID()
      const g2Id = randomUUID()
      const g3Id = randomUUID()
      // Insert initial duplicate pair first (chronological arrival: g1 Dec 20, g2 Dec 21 -> 24h <= 7d duplicate window).
      // g3 (Dec 29) is inserted afterwards to match tests/t10.incidents.test.ts; when all three exist upfront,
      // symmetric +/-90d scanning intentionally proposes both DUPLICATE_CLUSTER (g1+g2) and RECURRING_INCIDENT (g2+g3).
      await pool.query(
        `INSERT INTO public.grievances (
           grievance_id, reference, citizen_id, category_id, department_id,
           broad_location, description, priority, status, submitted_at, updated_at
         )
         VALUES
           ($1, 'GRV-T10-01', $3, $4, $5, 'Nanded, Market Square', 'Water pipeline leaking near market square', 'HIGH', 'ASSIGNED', '2026-12-20T10:00:00Z', '2026-12-20T10:00:00Z'),
           ($2, 'GRV-T10-02', $3, $4, $5, 'nanded market square', 'Water pipeline leak flooding market square', 'HIGH', 'ASSIGNED', '2026-12-21T10:00:00Z', '2026-12-21T10:00:00Z')`,
        [g1Id, g2Id, citizenId, cat.category_id, cat.responsible_department_id],
      )

      // RLS must be enabled on all T10 tables
      const rlsRes = await pool.query<{ tablename: string; rowsecurity: boolean }>(
        `SELECT tablename, rowsecurity FROM pg_tables
         WHERE schemaname = 'public' AND tablename IN ('grievance_embeddings', 'incidents', 'incident_members')
         ORDER BY tablename`,
      )
      expect(rlsRes.rows).toHaveLength(3)
      expect(rlsRes.rows.every(r => r.rowsecurity)).toBe(true)

      // Wrong vector dimension rejected
      await expect(
        pool.query(
          `INSERT INTO public.grievance_embeddings (grievance_id, model, dimensions, embedding_version, content_hash, embedding)
           VALUES ($1, 'gemini-embedding-001', 3, 'v1-grievance', $2, '[0.1,0.2,0.3]'::vector)`,
          [g1Id, 'a'.repeat(64)],
        ),
      ).rejects.toThrow()

      const embedder: EmbeddingProvider = {
        model: 'gemini-embedding-001',
        dimensions: 768,
        async embedTexts(texts) {
          return texts.map(() => {
            const v = new Array<number>(768).fill(0)
            v[0] = 1
            return v
          })
        },
      }
      const store = createPgIncidentStore(pool)
      const service = createIncidentService({ store, embedder })

      const dup = await service.detectCandidatesForGrievance(g2Id)
      expect(dup.proposedIncidents).toHaveLength(1)
      const dupInc = dup.proposedIncidents[0]!
      expect(dupInc.kind).toBe('DUPLICATE_CLUSTER')
      expect(dupInc.members.every(m => m.evidence?.retrievalMode === 'VECTOR')).toBe(true)

      // Later report (8d after g2, 9d after g1 -> outside 7d duplicate window, within 90d recurrence window)
      await pool.query(
        `INSERT INTO public.grievances (
           grievance_id, reference, citizen_id, category_id, department_id,
           broad_location, description, priority, status, submitted_at, updated_at
         )
         VALUES
           ($1, 'GRV-T10-03', $2, $3, $4, 'Nanded, Market Square', 'Water pipeline leak returned near market square', 'HIGH', 'ASSIGNED', '2026-12-29T10:00:00Z', '2026-12-29T10:00:00Z')`,
        [g3Id, citizenId, cat.category_id, cat.responsible_department_id],
      )

      const rec = await service.detectCandidatesForGrievance(g3Id)
      expect(rec.proposedIncidents).toHaveLength(1)
      const recInc = rec.proposedIncidents[0]!
      expect(recInc.kind).toBe('RECURRING_INCIDENT')

      const officerProfile: TrustedProfile = {
        userId: officerId,
        role: 'officer',
        departmentId: cat.responsible_department_id,
        active: true,
        preferredLanguage: 'en',
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
      }
      const caller = makeHumanCaller(
        { profile: officerProfile, expiresAt: '2027-01-01T00:00:00Z' },
        randomUUID(),
      )

      // Confirm g1 in duplicate cluster
      const confirmKey = randomUUID()
      const confirmedDup = await service.decideMembership(caller, dupInc.incidentId, g1Id, {
        decision: 'CONFIRM',
        reason: 'Confirmed duplicate cluster',
        expectedVersion: dupInc.version,
        idempotencyKey: confirmKey,
      })
      expect(confirmedDup.status).toBe('CONFIRMED')

      // Confirming g1 again in recurring incident MUST fail via partial unique index / check
      await expect(
        service.decideMembership(caller, recInc.incidentId, g1Id, {
          decision: 'CONFIRM',
          reason: 'Must conflict',
          expectedVersion: recInc.version,
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })

      // Reject g2 and confirm rescan does not re-propose rejected pair
      await service.decideMembership(caller, dupInc.incidentId, g2Id, {
        decision: 'REJECT',
        reason: 'Separate valve section',
        expectedVersion: confirmedDup.version,
        idempotencyKey: randomUUID(),
      })
      const rescan = await service.detectCandidatesForGrievance(g2Id)
      expect(rescan.proposedIncidents).toHaveLength(0)
      expect(rescan.rejectedSkippedCount).toBe(1)

      // Individual grievances remain untouched
      const gRows = await pool.query<{ status: string }>(
        'SELECT status FROM public.grievances WHERE grievance_id = ANY($1::uuid[])',
        [[g1Id, g2Id, g3Id]],
      )
      expect(gRows.rows.every(r => r.status === 'ASSIGNED')).toBe(true)

      // Audit logs persisted
      const auditCount = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM public.audit_logs
         WHERE action IN ('incident.candidate.propose', 'incident.member.confirm', 'incident.member.reject')`,
      )
      expect(auditCount.rows[0]!.count).toBeGreaterThanOrEqual(4)
    })
  })
})
