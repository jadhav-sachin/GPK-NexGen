type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import { createInMemoryRunStore } from '../../Backend/src/ai/workflow/index.js'
import {
  AI_SYSTEM_ACTOR,
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createFieldVerificationService,
  createInMemoryFieldVerificationStore,
} from '../../Backend/src/modules/field-verification/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  makeHumanCaller,
  type SystemCaller,
} from '../../Backend/src/modules/grievances/index.js'
import {
  createHotspotService,
  createInMemoryHotspotStore,
  type HotspotSourceGrievance,
} from '../../Backend/src/modules/hotspots/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 'x04-x06-key'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_D1_ID = '22222222-2222-4222-8222-111111111111'
const OFFICER_D2_ID = '22222222-2222-4222-8222-222222222222'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
const POLICY_V1 = 'a'.repeat(64)

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk: JwkWithMeta = {
  ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
  kid: KID,
  alg: 'ES256',
  use: 'sig',
}

function makeToken(userId: string) {
  const nowSec = Math.floor(Date.now() / 1000)
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' })).toString('base64url')
  const p = Buffer.from(
    JSON.stringify({ iss: ISSUER, aud: 'authenticated', sub: userId, exp: nowSec + 600 }),
  ).toString('base64url')
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `${h}.${p}.${sig}`
}

function makeSystemCaller(runId: string, requestId: string): SystemCaller {
  return {
    kind: 'system',
    actor: AI_SYSTEM_ACTOR,
    requestId,
    runId,
    model: 'gemini-3.5-flash-lite',
  }
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/** Generates a real valid 64x64 RGBA PNG buffer with controllable pixel patterns. */
function makeSyntheticPngBase64(pattern: 'pothole' | 'repaired' | 'pothole-crop' | 'blank'): string {
  const w = 64
  const h = 64
  const stride = w * 4 + 1
  const raw = Buffer.alloc(h * stride)

  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0
    for (let x = 0; x < w; x++) {
      const px = y * stride + 1 + x * 4
      let v = 180
      if (pattern === 'blank') {
        v = 128
      } else if (pattern === 'pothole') {
        v = (x % 8 < 4 ? 190 : 140) - (y > 20 && y < 44 && x > 18 && x < 46 ? 110 : 0)
      } else if (pattern === 'pothole-crop') {
        v = (x % 8 < 4 ? 192 : 142) - (y > 21 && y < 43 && x > 19 && x < 45 ? 108 : 0)
      } else if (pattern === 'repaired') {
        v = Math.min(250, 90 + Math.floor((x + y) * 1.2))
      }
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
  const idat = deflateSync(raw)
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ])
  return png.toString('base64')
}

function makeProfile(userId: string, role: TrustedProfile['role'], departmentId: string | null): TrustedProfile {
  if (role === 'officer') {
    return {
      userId,
      role: 'officer',
      departmentId: departmentId ?? 'D001',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    }
  }
  if (role === 'admin') {
    return {
      userId,
      role: 'admin',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: true,
      canAccessProtectedIdentity: true,
    }
  }
  return {
    userId,
    role: 'citizen',
    departmentId: null,
    active: true,
    preferredLanguage: 'en',
    canReviewUnassigned: false,
    canAccessProtectedIdentity: false,
  }
}

function makeCategory(): CategoryPolicy {
  return {
    categoryId: 'C001',
    category: 'Roads',
    subcategory: 'Pothole',
    responsibleDepartmentId: 'D001',
    defaultAssignee: 'Road Duty Officer (Demo)',
    slaDays: 5,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Standard road policy',
    policyVersion: POLICY_V1,
  }
}

function makeDept(id: string, name: string): DepartmentDetail {
  return {
    departmentId: id,
    departmentName: name,
    serviceScope: 'Civic infrastructure',
    jurisdictionType: 'district',
    jurisdictionMapping: 'Nanded',
    contactChannel: 'webhook_mock',
    mockWebhookId: `wh-${id.toLowerCase()}`,
    isRealContact: false,
  }
}

function buildTestHarness(options?: { readonly nowIso?: string }) {
  const profiles = createInMemoryProfileRepository([
    makeProfile(CITIZEN_ID, 'citizen', null),
    makeProfile(OFFICER_D1_ID, 'officer', 'D001'),
    makeProfile(OFFICER_D2_ID, 'officer', 'D002'),
    makeProfile(ADMIN_ID, 'admin', null),
  ])
  const verifier = createJwtVerifier({ supabaseUrl: SUPABASE_URL, fetchJwks: async () => [publicJwk] })
  const auth = createAuthService({
    supabaseUrl: SUPABASE_URL,
    webOrigin: 'http://localhost:5173',
    profiles,
    allowedRecoveryEmails: new Set(),
    jwtVerifier: verifier,
  })
  const policies = createInMemoryPolicyRepository({
    categories: [makeCategory()],
    departments: [makeDept('D001', 'Public Works'), makeDept('D002', 'Water Supply')],
  })
  const grievanceStore = createInMemoryGrievanceStore()
  const dispatchAdapter = createSimulatedDispatchAdapter()
  const nowDate = options?.nowIso ? new Date(options.nowIso) : new Date('2026-12-29T10:00:00.000Z')
  const grievances = createGrievanceService({
    store: grievanceStore,
    policies,
    dispatchAdapter,
    now: () => nowDate,
  })
  const fieldVerification = createFieldVerificationService({
    store: createInMemoryFieldVerificationStore(),
    grievances,
    now: () => nowDate,
    onRouteToHumanReview: async ({ grievanceId, expectedVersion, verificationId, verdict, requestId, reason }) => {
      await grievances.routeFailedActionToReview(
        makeSystemCaller('field-verify', requestId),
        grievanceId,
        {
          expectedVersion,
          idempotencyKey: `field-review:${verificationId}`,
          summary: reason,
          reason: verdict === 'DOUBTFUL' ? 'CONFLICTING_EVIDENCE' : 'UNCERTAIN',
        },
      )
    },
  })
  const hotspotRows: HotspotSourceGrievance[] = []
  const hotspotStore = createInMemoryHotspotStore({
    listGrievances: () => hotspotRows,
  })
  const hotspots = createHotspotService({
    store: hotspotStore,
    now: () => nowDate,
  })
  const grievanceScopes = new Map<string, { departmentId: string | null; identityHiding: boolean }>()
  const runs = createInMemoryRunStore({
    getGrievanceScope: grievanceId => grievanceScopes.get(grievanceId) ?? null,
  })

  const app = createApp({
    auth,
    domain: {
      policies,
      grievances,
      fieldVerification,
      hotspots,
      runs,
    },
  })

  return { app, auth, grievances, grievanceStore, fieldVerification, hotspots, hotspotRows, runs, profiles, grievanceScopes }
}

async function withServer(
  app: ReturnType<typeof createApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address() as { port: number }
  try {
    await fn(`http://127.0.0.1:${addr.port}`)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

describe('X04 Field Verification & Anti-Spoofing + X06 Recurring Hotspots + Audit Gaps', () => {
  it('X04: distinguishes plausible repair from reused/cropped/inconsistent/unclear evidence and enforces RBAC', async () => {
    const { app, grievances, profiles } = buildTestHarness()
    const citizenProfile = (await profiles.findByUserId(CITIZEN_ID))!
    const citizenCaller = makeHumanCaller(
      { profile: citizenProfile, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )
    const sysCaller = makeSystemCaller('run-1', randomUUID())

    const g1 = await grievances.createGrievance(citizenCaller, {
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      broadLocation: 'Nanded Station Road',
      description: 'Large pothole near Station Road bus stop.',
      summary: 'Pothole near Station Road',
    })
    await grievances.assessAndGate(sysCaller, {
      grievanceId: g1.grievanceId,
      expectedVersion: g1.version,
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      confidence: 0.91,
      summary: 'Pothole near Station Road',
      sentiment: 'NEGATIVE',
    })

    const g2 = await grievances.createGrievance(citizenCaller, {
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      broadLocation: 'Nanded Vazirabad',
      description: 'Road crater near Vazirabad square.',
      summary: 'Crater near Vazirabad',
    })
    await grievances.assessAndGate(sysCaller, {
      grievanceId: g2.grievanceId,
      expectedVersion: g2.version,
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      confidence: 0.88,
      summary: 'Crater near Vazirabad',
      sentiment: 'NEGATIVE',
    })

    const beforePng = makeSyntheticPngBase64('pothole')
    const afterPng = makeSyntheticPngBase64('repaired')
    const cropPng = makeSyntheticPngBase64('pothole-crop')
    const blankPng = makeSyntheticPngBase64('blank')

    await withServer(app, async baseUrl => {
      const officer1Token = makeToken(OFFICER_D1_ID)
      const officer2Token = makeToken(OFFICER_D2_ID)
      const citizenToken = makeToken(CITIZEN_ID)

      const citizenRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g1.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${citizenToken}` },
          body: JSON.stringify({
            officerNote: 'Attempted citizen upload',
            photos: [],
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(citizenRes.status).toBe(403)

      const crossDeptRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g1.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer2Token}` },
          body: JSON.stringify({
            officerNote: 'Cross-dept upload',
            photos: [],
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(crossDeptRes.status).toBe(403)

      const badMimeRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g1.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Bad file',
            photos: [
              {
                role: 'BEFORE',
                mimeType: 'image/png',
                dataBase64: Buffer.from('not-actually-a-png-file-123456').toString('base64'),
              },
            ],
            expectedVersion: 2,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(badMimeRes.status).toBe(400)

      const plausibleKey = randomUUID()
      const plausibleRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g1.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Patched pothole and compacted asphalt.',
            localityHint: 'Station Road, Nanded',
            observedAt: '2026-12-29T10:30:00.000Z',
            photos: [
              {
                role: 'BEFORE',
                mimeType: 'image/png',
                dataBase64: beforePng,
                capturedAt: '2026-12-29T10:05:00.000Z',
                localityHint: 'Station Road',
              },
              {
                role: 'AFTER',
                mimeType: 'image/png',
                dataBase64: afterPng,
                capturedAt: '2026-12-29T10:28:00.000Z',
                localityHint: 'Station Road',
              },
            ],
            expectedVersion: 2,
            idempotencyKey: plausibleKey,
          }),
        },
      )
      expect(plausibleRes.status).toBe(201)
      const plausibleBody = routes.submitFieldEvidence.response.parse(await plausibleRes.json())
      expect(plausibleBody.data.verdict).toBe('PLAUSIBLE_REPAIR')
      expect(plausibleBody.data.aiCanCertifyCompletion).toBe(false)
      expect(plausibleBody.data.apparentChanges.length).toBeGreaterThan(0)

      const replayRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g1.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Patched pothole and compacted asphalt.',
            localityHint: 'Station Road, Nanded',
            observedAt: '2026-12-29T10:30:00.000Z',
            photos: [
              {
                role: 'BEFORE',
                mimeType: 'image/png',
                dataBase64: beforePng,
                capturedAt: '2026-12-29T10:05:00.000Z',
                localityHint: 'Station Road',
              },
              {
                role: 'AFTER',
                mimeType: 'image/png',
                dataBase64: afterPng,
                capturedAt: '2026-12-29T10:28:00.000Z',
                localityHint: 'Station Road',
              },
            ],
            expectedVersion: 2,
            idempotencyKey: plausibleKey,
          }),
        },
      )
      expect(replayRes.status).toBe(201)
      const replayBody = routes.submitFieldEvidence.response.parse(await replayRes.json())
      expect(replayBody.data.verificationId).toBe(plausibleBody.data.verificationId)

      const reuseRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g2.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Submitted repair evidence for Vazirabad.',
            localityHint: 'Vazirabad',
            photos: [
              {
                role: 'BEFORE',
                mimeType: 'image/png',
                dataBase64: beforePng,
                capturedAt: '2026-12-29T10:05:00.000Z',
              },
              {
                role: 'AFTER',
                mimeType: 'image/png',
                dataBase64: cropPng,
                capturedAt: '2026-12-29T10:20:00.000Z',
              },
            ],
            expectedVersion: 2,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(reuseRes.status).toBe(201)
      const reuseBody = routes.submitFieldEvidence.response.parse(await reuseRes.json())
      expect(reuseBody.data.verdict).toBe('DOUBTFUL')
      expect(reuseBody.data.requiresHumanReview).toBe(true)
      expect(reuseBody.data.photos[0]!.reuseDetected).toBe(true)
      expect(reuseBody.data.photos[0]!.matchedGrievanceId).toBe(g1.grievanceId)

      // Confirm g2 transitioned to HUMAN_REVIEW when DOUBTFUL evidence was submitted
      const g2DetailRes = await fetch(
        `${baseUrl}${routes.grievance.path.replace(':id', g2.grievanceId)}`,
        { headers: { authorization: `Bearer ${officer1Token}` } },
      )
      expect(g2DetailRes.status).toBe(200)
      const g2Detail = routes.grievance.response.parse(await g2DetailRes.json())
      expect(g2Detail.data.status).toBe('HUMAN_REVIEW')
      expect(g2Detail.data.staffEvidence?.reviewReason).toBe('CONFLICTING_EVIDENCE')

      const unclearRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g2.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Quick check photo.',
            localityHint: 'Vazirabad',
            photos: [
              {
                role: 'BEFORE',
                mimeType: 'image/png',
                dataBase64: blankPng,
              },
            ],
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(unclearRes.status).toBe(201)
      const unclearBody = routes.submitFieldEvidence.response.parse(await unclearRes.json())
      expect(unclearBody.data.verdict).toBe('NEEDS_MORE_EVIDENCE')
      expect(unclearBody.data.suspiciousObservations).toHaveLength(0)
      expect(unclearBody.data.remainingUncertainty.join(' ').toLowerCase()).not.toContain('fraud')

      // 6. Location mismatch -> DOUBTFUL with suspicious locality observation
      const locMismatchRes = await fetch(
        `${baseUrl}${routes.submitFieldEvidence.path.replace(':id', g2.grievanceId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            officerNote: 'Uploaded repair photo.',
            localityHint: 'Bhokar Market',
            observedAt: '2026-12-29T11:00:00.000Z',
            photos: [
              {
                role: 'AFTER',
                mimeType: 'image/png',
                dataBase64: afterPng,
                capturedAt: '2026-12-29T10:55:00.000Z',
                localityHint: 'Bhokar Market',
              },
            ],
            expectedVersion: 3,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(locMismatchRes.status).toBe(201)
      const locMismatchBody = routes.submitFieldEvidence.response.parse(await locMismatchRes.json())
      expect(locMismatchBody.data.verdict).toBe('DOUBTFUL')
      expect(locMismatchBody.data.requiresHumanReview).toBe(true)
      expect(locMismatchBody.data.suspiciousObservations.some(s => s.includes('does not match'))).toBe(true)
    })
  })

  it('X06: separates simultaneous duplicate reports from recurring post-repair incidents and reviews recommendations', async () => {
    const { app, hotspotRows } = buildTestHarness({ nowIso: '2026-12-29T10:00:00.000Z' })

    const makeRow = (overrides: Partial<HotspotSourceGrievance>): HotspotSourceGrievance => ({
      grievanceId: randomUUID(),
      reference: `NV-${Math.floor(100000 + Math.random() * 899999)}`,
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Station Road',
      description: 'Road pothole leak',
      status: 'ASSIGNED',
      identityHiding: false,
      submittedAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
      resolvedAt: null,
      ...overrides,
    })

    hotspotRows.push(
      makeRow({ reference: 'NV-100001', submittedAt: '2026-12-28T09:00:00.000Z' }),
      makeRow({ reference: 'NV-100002', submittedAt: '2026-12-28T11:00:00.000Z' }),
      makeRow({ reference: 'NV-100003', submittedAt: '2026-12-28T14:00:00.000Z' }),
      makeRow({
        reference: 'NV-200001',
        broadLocation: 'MG Road',
        status: 'CLOSED',
        submittedAt: '2026-07-10T10:00:00.000Z',
        updatedAt: '2026-07-14T10:00:00.000Z',
        resolvedAt: '2026-07-14T10:00:00.000Z',
      }),
      makeRow({
        reference: 'NV-200002',
        broadLocation: 'MG Road',
        status: 'RESOLVED',
        submittedAt: '2026-09-20T10:00:00.000Z',
        updatedAt: '2026-09-24T10:00:00.000Z',
        resolvedAt: '2026-09-24T10:00:00.000Z',
      }),
      makeRow({
        reference: 'NV-200003',
        broadLocation: 'MG Road',
        status: 'ASSIGNED',
        submittedAt: '2026-12-20T10:00:00.000Z',
      }),
    )

    await withServer(app, async baseUrl => {
      const officer1Token = makeToken(OFFICER_D1_ID)
      const officer2Token = makeToken(OFFICER_D2_ID)

      const analyzeRes = await fetch(`${baseUrl}${routes.analyzeHotspots.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
        body: JSON.stringify({ recurrenceWindowDays: 180, duplicateWindowDays: 7 }),
      })
      expect(analyzeRes.status).toBe(200)
      const analyzed = routes.analyzeHotspots.response.parse(await analyzeRes.json())
      expect(analyzed.data.length).toBe(2)

      const recurring = analyzed.data.find(h => h.broadLocation === 'MG Road')!
      const simultaneous = analyzed.data.find(h => h.broadLocation === 'Station Road')!

      expect(simultaneous.patternType).toBe('SIMULTANEOUS_DUPLICATE_CLUSTER')
      expect(simultaneous.distinctIncidentCount).toBe(1)
      expect(simultaneous.recurrenceCount).toBe(0)
      expect(simultaneous.recommendations).toHaveLength(0)

      expect(recurring.patternType).toBe('RECURRING_HOTSPOT')
      expect(recurring.distinctIncidentCount).toBe(3)
      expect(recurring.recurrenceCount).toBe(2)
      expect(recurring.citations.map(c => c.reference)).toEqual(['NV-200001', 'NV-200002', 'NV-200003'])
      expect(recurring.rootCauseHypotheses.every(h => h.confidence === 'LOW' || h.confidence === 'MEDIUM')).toBe(true)
      expect(recurring.recommendations.length).toBeGreaterThan(0)

      const rec = recurring.recommendations[0]!

      const deniedRes = await fetch(
        `${baseUrl}${routes.reviewHotspotRecommendation.path.replace(':id', rec.recommendationId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer2Token}` },
          body: JSON.stringify({
            decision: 'APPROVE',
            reason: 'Cross dept attempt',
            expectedVersion: rec.version,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(deniedRes.status).toBe(403)

      const approveRes = await fetch(
        `${baseUrl}${routes.reviewHotspotRecommendation.path.replace(':id', rec.recommendationId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${officer1Token}` },
          body: JSON.stringify({
            decision: 'APPROVE',
            reason: 'Schedule subsurface drainage check along MG Road.',
            expectedVersion: rec.version,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(approveRes.status).toBe(200)
      const approved = routes.reviewHotspotRecommendation.response.parse(await approveRes.json())
      expect(approved.data.status).toBe('APPROVED')
      expect(approved.data.version).toBe(2)
    })
  })

  it('Audit gaps: exposes staffEvidence only to staff and scopes officer runs without N+1', async () => {
    const { app, grievances, runs, profiles, grievanceScopes } = buildTestHarness()
    const citizenProfile = (await profiles.findByUserId(CITIZEN_ID))!
    const citizenCaller = makeHumanCaller(
      { profile: citizenProfile, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )
    const sysCaller = makeSystemCaller('run-audit', randomUUID())

    const g1 = await grievances.createGrievance(citizenCaller, {
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      broadLocation: 'Nanded',
      description: 'Broken culvert cover.',
      summary: 'Broken culvert',
    })
    await grievances.assessAndGate(sysCaller, {
      grievanceId: g1.grievanceId,
      expectedVersion: g1.version,
      idempotencyKey: randomUUID(),
      categoryId: 'C001',
      confidence: 0.42,
      summary: 'Broken culvert',
      sentiment: 'URGENT',
    })
    grievanceScopes.set(g1.grievanceId, { departmentId: 'D001', identityHiding: false })

    const traceId = 'e24fa6488857c751228898916e86c388'
    await runs.withTransaction(async tx => {
      await tx.insertRun({
        runId: randomUUID(),
        grievanceId: g1.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'REVIEW',
        traceId,
        requestId: randomUUID(),
        policyVersion: POLICY_V1,
        idempotencyKey: 'run-g1',
        at: '2026-12-29T10:00:00.000Z',
      })
    })

    await withServer(app, async baseUrl => {
      const citizenToken = makeToken(CITIZEN_ID)
      const officer1Token = makeToken(OFFICER_D1_ID)
      const officer2Token = makeToken(OFFICER_D2_ID)

      const citizenDetailRes = await fetch(
        `${baseUrl}${routes.grievance.path.replace(':id', g1.grievanceId)}`,
        { headers: { authorization: `Bearer ${citizenToken}` } },
      )
      expect(citizenDetailRes.status).toBe(200)
      const citizenDetail = routes.grievance.response.parse(await citizenDetailRes.json())
      expect(citizenDetail.data.staffEvidence).toBeUndefined()

      const officerDetailRes = await fetch(
        `${baseUrl}${routes.grievance.path.replace(':id', g1.grievanceId)}`,
        { headers: { authorization: `Bearer ${officer1Token}` } },
      )
      expect(officerDetailRes.status).toBe(200)
      const officerDetail = routes.grievance.response.parse(await officerDetailRes.json())
      expect(officerDetail.data.staffEvidence).toEqual({
        sentiment: 'URGENT',
        confidence: 0.42,
        policyVersion: POLICY_V1,
        reviewReason: 'UNCERTAIN',
        sensitive: false,
        identityHiding: false,
        identityProtected: false,
      })

      const runs1Res = await fetch(`${baseUrl}${routes.runs.path}`, {
        headers: { authorization: `Bearer ${officer1Token}` },
      })
      expect(runs1Res.status).toBe(200)
      const runs1 = routes.runs.response.parse(await runs1Res.json())
      expect(runs1.data).toHaveLength(1)
      expect(runs1.data[0]!.traceId).toBe(traceId)
      expect(runs1.data[0]!.traceUrl).toBe(`https://cloud.langfuse.com/trace/${traceId}`)
      expect(runs1.data[0]!.policyVersion).toBe(POLICY_V1)

      const runs2Res = await fetch(`${baseUrl}${routes.runs.path}`, {
        headers: { authorization: `Bearer ${officer2Token}` },
      })
      expect(runs2Res.status).toBe(200)
      const runs2 = routes.runs.response.parse(await runs2Res.json())
      expect(runs2.data).toHaveLength(0)
    })
  })
})
