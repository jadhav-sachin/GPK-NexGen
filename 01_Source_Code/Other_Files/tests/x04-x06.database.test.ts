import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import { createPgRunStore } from '../../Backend/src/ai/workflow/index.js'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createFieldVerificationService,
  createPgFieldVerificationStore,
} from '../../Backend/src/modules/field-verification/index.js'
import {
  createGrievanceService,
  createPgGrievanceStore,
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import {
  createHotspotService,
  createPgHotspotStore,
} from '../../Backend/src/modules/hotspots/index.js'
import { createPgPolicyRepository } from '../../Backend/src/modules/policy/index.js'
import { migrateAll, sourceClient } from '../scripts/import/database.js'
import { suppliedDirectory } from './import-fixtures.js'

const maintenanceUrl = process.env.T03_TEST_DATABASE_URL
const requireDbTests = process.env.CI === 'true' || process.env.T03_REQUIRE_DB_TESTS === 'true'
if (requireDbTests && !maintenanceUrl) {
  throw new Error('T03_TEST_DATABASE_URL is required in CI so PostgreSQL tests cannot be skipped.')
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  let c = 0xffffffff
  const combined = Buffer.concat([typeBuf, data])
  for (let i = 0; i < combined.length; i++) {
    c ^= combined[i]!
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  crcBuf.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function makeTestPngBase64(seed: number): string {
  const w = 48
  const h = 48
  const stride = w * 4 + 1
  const raw = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0
    for (let x = 0; x < w; x++) {
      const px = y * stride + 1 + x * 4
      const v = (x * seed + y * 5) % 255
      raw[px] = v
      raw[px + 1] = v
      raw[px + 2] = v
      raw[px + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', deflateSync(raw)),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

async function withMigratedDatabase(run: (pool: Pool) => Promise<void>) {
  const admin = sourceClient(maintenanceUrl)
  const url = new URL(maintenanceUrl!)
  if (!['127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Test cluster must be on loopback')
  const name = 'x04_x06_test_' + randomUUID().replaceAll('-', '')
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

describe.skipIf(!maintenanceUrl)('X04 & X06 PostgreSQL integration', () => {
  it('applies migration 20261230000600 with RLS, persists X04/X06, and runs bounded department run queries', async () => {
    await withMigratedDatabase(async pool => {
      const rlsRes = await pool.query<{ tablename: string; rowsecurity: boolean }>(
        `SELECT tablename, rowsecurity
         FROM pg_tables
         WHERE schemaname = 'public'
           AND tablename IN ('field_verifications', 'field_evidence_photos', 'recurring_hotspots', 'hotspot_recommendations')
         ORDER BY tablename ASC`,
      )
      expect(rlsRes.rows).toEqual([
        { tablename: 'field_evidence_photos', rowsecurity: true },
        { tablename: 'field_verifications', rowsecurity: true },
        { tablename: 'hotspot_recommendations', rowsecurity: true },
        { tablename: 'recurring_hotspots', rowsecurity: true },
      ])

      const citizenId = randomUUID()
      const officerId = randomUUID()
      const catRes = await pool.query<{ category_id: string; responsible_department_id: string }>(
        `SELECT category_id, responsible_department_id FROM nivaran_source.categories ORDER BY category_id ASC LIMIT 1`,
      )
      const { category_id: catId, responsible_department_id: deptId } = catRes.rows[0]!

      await pool.query(
        `INSERT INTO public.profiles (user_id, role, department_id, preferred_language, active, provisioned_by)
         VALUES ($1, 'citizen', NULL, 'en', true, 'citizen_signup'), ($2, 'officer', $3, 'en', true, 'approved_seed')`,
        [citizenId, officerId, deptId],
      )

      const policies = createPgPolicyRepository(pool)
      const grievances = createGrievanceService({
        store: createPgGrievanceStore(pool),
        policies,
        dispatchAdapter: createSimulatedDispatchAdapter(),
      })

      const citizenProfile: TrustedProfile = {
        userId: citizenId,
        role: 'citizen',
        departmentId: null,
        active: true,
        preferredLanguage: 'en',
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
      }
      const officerProfile: TrustedProfile = {
        userId: officerId,
        role: 'officer',
        departmentId: deptId,
        active: true,
        preferredLanguage: 'en',
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
      }
      const citizenCaller = makeHumanCaller(
        { profile: citizenProfile, expiresAt: '2027-01-01T00:00:00.000Z' },
        randomUUID(),
      )
      const officerCaller = makeHumanCaller(
        { profile: officerProfile, expiresAt: '2027-01-01T00:00:00.000Z' },
        randomUUID(),
      )

      const g1 = await grievances.createGrievance(citizenCaller, {
        idempotencyKey: randomUUID(),
        categoryId: catId,
        broadLocation: 'MG Road, Nanded',
        description: 'Pothole repair verification needed on MG Road.',
        summary: 'Pothole on MG Road',
      })
      const g2 = await grievances.createGrievance(citizenCaller, {
        idempotencyKey: randomUUID(),
        categoryId: catId,
        broadLocation: 'MG Road, Nanded',
        description: 'Recurring pothole at same MG Road junction.',
        summary: 'Recurring pothole on MG Road',
      })

      const fieldVerification = createFieldVerificationService({
        store: createPgFieldVerificationStore(pool),
        grievances,
      })

      const fv = await fieldVerification.submitEvidence(officerCaller, g1.grievanceId, {
        officerNote: 'Patched pothole with hot-mix asphalt.',
        localityHint: 'MG Road, Nanded',
        observedAt: new Date().toISOString(),
        photos: [
          {
            role: 'BEFORE',
            mimeType: 'image/png',
            dataBase64: makeTestPngBase64(3),
            capturedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
            localityHint: 'MG Road',
          },
          {
            role: 'AFTER',
            mimeType: 'image/png',
            dataBase64: makeTestPngBase64(17),
            capturedAt: new Date().toISOString(),
            localityHint: 'MG Road',
          },
        ],
        expectedVersion: g1.version,
        idempotencyKey: randomUUID(),
      })
      expect(fv.aiCanCertifyCompletion).toBe(false)
      expect(fv.photos).toHaveLength(2)

      const hotspots = createHotspotService({
        store: createPgHotspotStore(pool),
      })
      const analyzed = await hotspots.analyzeHotspots(officerCaller, {
        recurrenceWindowDays: 180,
        duplicateWindowDays: 7,
      })
      expect(analyzed.length).toBeGreaterThanOrEqual(1)
      expect(analyzed[0]!.citations.some(c => c.grievanceId === g2.grievanceId)).toBe(true)

      const runs = createPgRunStore(pool)
      await runs.withTransaction(async tx => {
        await tx.insertRun({
          runId: randomUUID(),
          grievanceId: g1.grievanceId,
          conversationId: null,
          workflow: 'ASSIGNMENT',
          state: 'SUCCEEDED',
          traceId: 'e24fa6488857c751228898916e86c388',
          requestId: randomUUID(),
          policyVersion: 'V1',
          idempotencyKey: randomUUID(),
          at: new Date().toISOString(),
        })
      })
      const deptRuns = await runs.listRunsByDepartment!({ departmentId: deptId, limit: 10 })
      expect(deptRuns.items).toHaveLength(1)
      expect(deptRuns.items[0]!.grievanceId).toBe(g1.grievanceId)
    })
  })
})
