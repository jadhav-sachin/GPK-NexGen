type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import type { EmbeddingProvider } from '../../Backend/src/modules/history/index.js'
import {
  DEFAULT_INCIDENT_THRESHOLDS,
  computeKeywordOverlap,
  createInMemoryIncidentStore,
  createIncidentService,
  evaluateCandidatePair,
  normalizeBroadLocation,
  resolveIncidentThresholds,
  type OperationalGrievance,
} from '../../Backend/src/modules/incidents/index.js'
import { createInMemoryPolicyRepository } from '../../Backend/src/modules/policy/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 't10-es256-key'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B_ID = '11111111-1111-4111-8111-222222222222'
const OFFICER_D1_ID = '22222222-2222-4222-8222-111111111111'
const OFFICER_D2_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_CENTRAL_ID = '22222222-2222-4222-8222-333333333333'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'

const POLICY_VERSION = 'a'.repeat(64)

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

const citizenAProfile: TrustedProfile = {
  userId: CITIZEN_A_ID,
  role: 'citizen',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const citizenBProfile: TrustedProfile = {
  userId: CITIZEN_B_ID,
  role: 'citizen',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const officerD1Profile: TrustedProfile = {
  userId: OFFICER_D1_ID,
  role: 'officer',
  departmentId: 'D001',
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const officerD2Profile: TrustedProfile = {
  userId: OFFICER_D2_ID,
  role: 'officer',
  departmentId: 'D002',
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const officerCentralProfile: TrustedProfile = {
  userId: OFFICER_CENTRAL_ID,
  role: 'officer',
  departmentId: 'D009',
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
}
const adminProfile: TrustedProfile = {
  userId: ADMIN_ID,
  role: 'admin',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: true,
}

function makeOperationalGrievance(overrides: Partial<OperationalGrievance> = {}): OperationalGrievance {
  return {
    grievanceId: randomUUID(),
    reference: `GRV-${randomUUID().slice(0, 8)}`,
    citizenId: CITIZEN_A_ID,
    categoryId: 'C001',
    departmentId: 'D001',
    broadLocation: 'Nanded, Market Square',
    description: 'Main water pipeline burst near market square causing road flooding.',
    status: 'ASSIGNED',
    identityHiding: false,
    submittedAt: '2026-12-20T10:00:00.000Z',
    embedding: {
      model: 'gemini-embedding-001',
      dimensions: 4,
      values: [0.9, 0.1, 0, 0],
    },
    ...overrides,
  }
}

function vectorForCosine(cos: number): number[] {
  const clamped = Math.max(-1, Math.min(1, cos))
  return [clamped, Math.sqrt(Math.max(0, 1 - clamped * clamped)), 0, 0]
}

describe('T10 incident fusion detector & thresholds', () => {
  it('normalizes broad locations and treats blank or placeholder locations as missing', () => {
    expect(normalizeBroadLocation('  Nanded, Market-Square!!  ')).toBe('nanded market square')
    expect(normalizeBroadLocation('nanded market square')).toBe('nanded market square')
    expect(normalizeBroadLocation(null)).toBeNull()
    expect(normalizeBroadLocation('   ')).toBeNull()
    expect(normalizeBroadLocation('unknown')).toBeNull()
    expect(normalizeBroadLocation('N/A')).toBeNull()
    expect(normalizeBroadLocation('unspecified')).toBeNull()
  })

  it('validates configurable thresholds and rejects invalid ranges', () => {
    const custom = resolveIncidentThresholds({
      semanticSimilarity: 0.9,
      duplicateWindowDays: 3,
      recurrenceWindowDays: 45,
      minKeywordOverlap: 0.6,
    })
    expect(custom.semanticSimilarity).toBe(0.9)
    expect(custom.duplicateWindowDays).toBe(3)
    expect(custom.recurrenceWindowDays).toBe(45)
    expect(() => resolveIncidentThresholds({ semanticSimilarity: 1.5 })).toThrow()
    expect(() => resolveIncidentThresholds({ duplicateWindowDays: 0 })).toThrow()
    expect(() => resolveIncidentThresholds({ duplicateWindowDays: 10, recurrenceWindowDays: 5 })).toThrow()
    expect(() => resolveIncidentThresholds({ minKeywordOverlap: -0.1 })).toThrow()
  })

  it('rejects same issue / different location', () => {
    const a = makeOperationalGrievance({ broadLocation: 'Nanded, Market Square' })
    const b = makeOperationalGrievance({
      broadLocation: 'Bhokar, Station Road',
      submittedAt: '2026-12-21T10:00:00.000Z',
    })
    const result = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(result.matched).toBe(false)
    if (!result.matched) {
      expect(result.reason).toBe('DIFFERENT_LOCATION')
      expect(result.evidence.locationMatch).toBe(false)
      expect(result.evidence.missingLocation).toBe(false)
      expect(result.evidence.semanticSimilarity).toBeCloseTo(1, 4)
    }
  })

  it('rejects different issue / same location (both category mismatch and low semantic similarity)', () => {
    const a = makeOperationalGrievance({
      categoryId: 'C001',
      description: 'Water pipeline leaking near bus stand.',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [1, 0, 0, 0] },
    })
    const bDiffCat = makeOperationalGrievance({
      categoryId: 'C002',
      description: 'Streetlight pole not working near bus stand.',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [1, 0, 0, 0] },
    })
    const catRes = evaluateCandidatePair(a, bDiffCat, DEFAULT_INCIDENT_THRESHOLDS)
    expect(catRes.matched).toBe(false)
    if (!catRes.matched) {
      expect(catRes.reason).toBe('CATEGORY_MISMATCH')
      expect(catRes.evidence.categoryCompatible).toBe(false)
      expect(catRes.evidence.locationMatch).toBe(true)
    }

    const bDiffSem = makeOperationalGrievance({
      categoryId: 'C001',
      description: 'Request for new drinking water connection.',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [0, 1, 0, 0] },
    })
    const semRes = evaluateCandidatePair(a, bDiffSem, DEFAULT_INCIDENT_THRESHOLDS)
    expect(semRes.matched).toBe(false)
    if (!semRes.matched) {
      expect(semRes.reason).toBe('LOW_SIMILARITY')
      expect(semRes.evidence.retrievalMode).toBe('VECTOR')
      expect(semRes.evidence.semanticSimilarity).toBeCloseTo(0, 4)
    }
  })

  it('blocks grouping when broad location is missing or placeholder', () => {
    const a = makeOperationalGrievance({ broadLocation: null })
    const b = makeOperationalGrievance({ broadLocation: 'Nanded, Market Square' })
    const res1 = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res1.matched).toBe(false)
    if (!res1.matched) {
      expect(res1.reason).toBe('MISSING_LOCATION')
      expect(res1.evidence.missingLocation).toBe(true)
    }

    const c = makeOperationalGrievance({ broadLocation: 'unknown' })
    const res2 = evaluateCandidatePair(c, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res2.matched).toBe(false)
    if (!res2.matched) {
      expect(res2.reason).toBe('MISSING_LOCATION')
      expect(res2.evidence.missingLocation).toBe(true)
    }
  })

  it('distinguishes duplicate candidates from distinct recurring incidents and respects configurable thresholds', () => {
    const base = makeOperationalGrievance({
      submittedAt: '2026-12-01T10:00:00.000Z',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(1) },
    })
    const withinDup = makeOperationalGrievance({
      submittedAt: '2026-12-04T10:00:00.000Z', // 3 days later
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(0.85) },
    })
    const dupEval = evaluateCandidatePair(base, withinDup, DEFAULT_INCIDENT_THRESHOLDS)
    expect(dupEval.matched).toBe(true)
    if (dupEval.matched) {
      expect(dupEval.relation).toBe('DUPLICATE_CANDIDATE')
      expect(dupEval.incidentKind).toBe('DUPLICATE_CLUSTER')
      expect(dupEval.evidence.withinDuplicateWindow).toBe(true)
      expect(dupEval.evidence.retrievalMode).toBe('VECTOR')
    }

    // Tightening semantic threshold rejects 0.85 cosine pair
    const strictEval = evaluateCandidatePair(
      base,
      withinDup,
      resolveIncidentThresholds({ semanticSimilarity: 0.92 }),
    )
    expect(strictEval.matched).toBe(false)
    if (!strictEval.matched) expect(strictEval.reason).toBe('LOW_SIMILARITY')

    // Tightening duplicate window turns 3-day-apart pair into a recurring incident
    const shortWindowEval = evaluateCandidatePair(
      base,
      withinDup,
      resolveIncidentThresholds({ duplicateWindowDays: 2, recurrenceWindowDays: 30 }),
    )
    expect(shortWindowEval.matched).toBe(true)
    if (shortWindowEval.matched) {
      expect(shortWindowEval.relation).toBe('RECURRING_INSTANCE')
      expect(shortWindowEval.incidentKind).toBe('RECURRING_INCIDENT')
      expect(shortWindowEval.evidence.withinDuplicateWindow).toBe(false)
      expect(shortWindowEval.evidence.withinRecurrenceWindow).toBe(true)
    }

    // Repeated incident 25 days apart -> distinct recurring incident
    const repeatedLater = makeOperationalGrievance({
      submittedAt: '2026-12-26T10:00:00.000Z',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(0.95) },
    })
    const recEval = evaluateCandidatePair(base, repeatedLater, DEFAULT_INCIDENT_THRESHOLDS)
    expect(recEval.matched).toBe(true)
    if (recEval.matched) {
      expect(recEval.relation).toBe('RECURRING_INSTANCE')
      expect(recEval.incidentKind).toBe('RECURRING_INCIDENT')
      expect(recEval.evidence.withinDuplicateWindow).toBe(false)
      expect(recEval.evidence.withinRecurrenceWindow).toBe(true)
    }

    // Prior case already RESOLVED/CLOSED -> recurring incident even 2 days later
    const closedBase = makeOperationalGrievance({
      submittedAt: '2026-12-01T10:00:00.000Z',
      status: 'CLOSED',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(1) },
    })
    const repeatAfterClose = makeOperationalGrievance({
      submittedAt: '2026-12-03T10:00:00.000Z',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(0.96) },
    })
    const afterCloseEval = evaluateCandidatePair(closedBase, repeatAfterClose, DEFAULT_INCIDENT_THRESHOLDS)
    expect(afterCloseEval.matched).toBe(true)
    if (afterCloseEval.matched) {
      expect(afterCloseEval.relation).toBe('RECURRING_INSTANCE')
      expect(afterCloseEval.incidentKind).toBe('RECURRING_INCIDENT')
      expect(afterCloseEval.evidence.priorCaseClosed).toBe(true)
    }

    // Outside 90-day recurrence window -> not matched
    const ancient = makeOperationalGrievance({
      submittedAt: '2026-08-01T10:00:00.000Z',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: vectorForCosine(1) },
    })
    const oldEval = evaluateCandidatePair(base, ancient, DEFAULT_INCIDENT_THRESHOLDS)
    expect(oldEval.matched).toBe(false)
    if (!oldEval.matched) expect(oldEval.reason).toBe('OUTSIDE_WINDOW')
  })

  it('falls back honestly to KEYWORD overlap when embeddings are missing or dimension-mismatched', () => {
    const a = makeOperationalGrievance({
      description: 'Main water pipeline burst near market square flooding road',
      embedding: null,
    })
    const b = makeOperationalGrievance({
      description: 'Water pipeline burst near market square flooding road again',
      embedding: null,
    })
    const overlap = computeKeywordOverlap(a.description, b.description)
    expect(overlap).not.toBeNull()
    expect(overlap!).toBeGreaterThanOrEqual(0.5)

    const result = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(result.matched).toBe(true)
    if (result.matched) {
      expect(result.evidence.retrievalMode).toBe('KEYWORD')
      expect(result.evidence.semanticSimilarity).toBeNull()
      expect(result.evidence.keywordOverlap).toBeCloseTo(overlap!, 4)
    }

    const mismatchedA = makeOperationalGrievance({
      description: 'Main water pipeline burst near market square flooding road',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [1, 0, 0, 0] },
    })
    const mismatchedB = makeOperationalGrievance({
      description: 'Main water pipeline burst near market square flooding road',
      embedding: { model: 'other-model', dimensions: 3, values: [1, 0, 0] },
    })
    const mismatchRes = evaluateCandidatePair(mismatchedA, mismatchedB, DEFAULT_INCIDENT_THRESHOLDS)
    expect(mismatchRes.matched).toBe(true)
    if (mismatchRes.matched) {
      expect(mismatchRes.evidence.retrievalMode).toBe('KEYWORD')
      expect(mismatchRes.evidence.semanticSimilarity).toBeNull()
    }
  })
})

describe('T10 incident service, authorization, preservation & HTTP API', () => {
  function setupEnvironment() {
    const profiles = createInMemoryProfileRepository([
      citizenAProfile,
      citizenBProfile,
      officerD1Profile,
      officerD2Profile,
      officerCentralProfile,
      adminProfile,
    ])
    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: 'http://localhost:5173',
      profiles,
      allowedRecoveryEmails: new Set(),
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
      }),
    })

    const policies = createInMemoryPolicyRepository({
      categories: [
        {
          categoryId: 'C001',
          category: 'Water Supply',
          subcategory: 'Pipe Leak',
          responsibleDepartmentId: 'D001',
          defaultAssignee: 'Water Desk',
          slaDays: 3,
          defaultPriority: 'HIGH',
          sensitive: false,
          identityHiding: false,
          autoResolutionAllowed: true,
          policyNote: 'Routine confirmation required',
          policyVersion: POLICY_VERSION,
        },
        {
          categoryId: 'C003',
          category: 'Safety',
          subcategory: 'Harassment',
          responsibleDepartmentId: 'D001',
          defaultAssignee: 'Safety Desk',
          slaDays: 2,
          defaultPriority: 'CRITICAL',
          sensitive: true,
          identityHiding: true,
          autoResolutionAllowed: false,
          policyNote: 'Protected human review',
          policyVersion: POLICY_VERSION,
        },
      ],
      departments: [
        {
          departmentId: 'D001',
          departmentName: 'Water Department',
          serviceScope: 'Water supply',
          jurisdictionType: 'Taluka',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'mock-d1',
          isRealContact: false,
        },
      ],
    })
    const grievanceStore = createInMemoryGrievanceStore(policies)
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
    })

    const incidentStore = createInMemoryIncidentStore()
    const embedder: EmbeddingProvider = {
      model: 'gemini-embedding-001',
      dimensions: 4,
      async embedTexts(texts) {
        return texts.map(text => {
          if (text.toLowerCase().includes('water') || text.toLowerCase().includes('pipe')) {
            return [0.95, 0.31, 0, 0]
          }
          return [0, 0, 1, 0]
        })
      },
    }
    const incidents = createIncidentService({
      store: incidentStore,
      embedder,
      thresholds: DEFAULT_INCIDENT_THRESHOLDS,
    })

    const app = createApp({ auth, domain: { policies, grievances, incidents } })
    return {
      app,
      grievances,
      incidentStore,
      incidents,
      citizenACaller: makeHumanCaller({ profile: citizenAProfile, expiresAt: new Date(Date.now() + 600_000).toISOString() }, randomUUID()),
      citizenBCaller: makeHumanCaller({ profile: citizenBProfile, expiresAt: new Date(Date.now() + 600_000).toISOString() }, randomUUID()),
      officerD1Caller: makeHumanCaller({ profile: officerD1Profile, expiresAt: new Date(Date.now() + 600_000).toISOString() }, randomUUID()),
      officerD2Caller: makeHumanCaller({ profile: officerD2Profile, expiresAt: new Date(Date.now() + 600_000).toISOString() }, randomUUID()),
      adminCaller: makeHumanCaller({ profile: adminProfile, expiresAt: new Date(Date.now() + 600_000).toISOString() }, randomUUID()),
    }
  }

  it('preserves individual grievance IDs, timelines, and notifications; handles reject without re-proposing, confirm conflict, stale version, and idempotency', async () => {
    const env = setupEnvironment()

    // Create two distinct routine grievances via T06 service
    const g1 = await env.grievances.createGrievance(env.citizenACaller, {
      idempotencyKey: randomUUID(),
      description: 'Water pipe leaking heavily near Market Square',
      categoryId: 'C001',
      broadLocation: 'Nanded, Market Square',
      priority: 'HIGH',
      summary: 'Pipe leak near Market Square',
    })
    const g2 = await env.grievances.createGrievance(env.citizenBCaller, {
      idempotencyKey: randomUUID(),
      description: 'Same water pipe leak flooding Market Square road',
      categoryId: 'C001',
      broadLocation: 'nanded market-square',
      priority: 'HIGH',
      summary: 'Water leak flooding road',
    })

    const g1EventsBefore = await env.grievances.listTimeline(env.citizenACaller, g1.grievanceId, { limit: 20 })
    const g2EventsBefore = await env.grievances.listTimeline(env.citizenBCaller, g2.grievanceId, { limit: 20 })
    const g1NotifsBefore = await env.grievances.listNotifications(env.citizenACaller, { limit: 20 })
    const g2NotifsBefore = await env.grievances.listNotifications(env.citizenBCaller, { limit: 20 })

    // Seed operational records into incident store
    env.incidentStore.putGrievance({
      grievanceId: g1.grievanceId,
      reference: g1.reference,
      citizenId: CITIZEN_A_ID,
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      description: 'Water pipe leaking heavily near Market Square',
      status: g1.status,
      identityHiding: false,
      submittedAt: '2026-12-20T09:00:00.000Z',
    })
    env.incidentStore.putGrievance({
      grievanceId: g2.grievanceId,
      reference: g2.reference,
      citizenId: CITIZEN_B_ID,
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'nanded market-square',
      description: 'Same water pipe leak flooding Market Square road',
      status: g2.status,
      identityHiding: false,
      submittedAt: '2026-12-21T09:00:00.000Z',
    })

    const proposal = await env.incidents.detectCandidatesForGrievance(g2.grievanceId)
    expect(proposal.skippedReason).toBeNull()
    expect(proposal.proposedIncidents).toHaveLength(1)
    const inc = proposal.proposedIncidents[0]!
    expect(inc.kind).toBe('DUPLICATE_CLUSTER')
    expect(inc.status).toBe('CANDIDATE')
    expect(inc.members).toHaveLength(2)
    expect(inc.members.every(m => m.state === 'CANDIDATE')).toBe(true)
    expect(inc.members[0]?.evidence?.retrievalMode).toBe('VECTOR')
    expect(inc.members[0]?.evidence?.semanticSimilarity).toBeGreaterThanOrEqual(0.8)

    // Missing location grievance is never silently grouped
    const gMissingLoc = makeOperationalGrievance({ broadLocation: null })
    env.incidentStore.putGrievance(gMissingLoc)
    const missingProposal = await env.incidents.detectCandidatesForGrievance(gMissingLoc.grievanceId)
    expect(missingProposal.skippedReason).toBe('MISSING_LOCATION')
    expect(missingProposal.proposedIncidents).toHaveLength(0)

    // Stale version fails with 409 CONFLICT
    await expect(
      env.incidents.decideMembership(env.officerD1Caller, inc.incidentId, g2.grievanceId, {
        decision: 'REJECT',
        reason: 'Separate branch line',
        expectedVersion: 99,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Candidate rejection with idempotent replay
    const rejectKey = randomUUID()
    const rejected = await env.incidents.decideMembership(env.officerD1Caller, inc.incidentId, g2.grievanceId, {
      decision: 'REJECT',
      reason: 'Confirmed separate pipe feeder by field check',
      expectedVersion: inc.version,
      idempotencyKey: rejectKey,
    })
    expect(rejected.version).toBe(inc.version + 1)
    const rejectedMember = rejected.members.find(m => m.grievanceId === g2.grievanceId)!
    expect(rejectedMember.state).toBe('REJECTED')
    expect(rejectedMember.reviewerId).toBe(OFFICER_D1_ID)
    expect(rejectedMember.decisionReason).toBe('Confirmed separate pipe feeder by field check')
    expect(rejectedMember.reviewedAt).toBeTruthy()

    // Same idempotency key + same payload replays cleanly
    const replayed = await env.incidents.decideMembership(env.officerD1Caller, inc.incidentId, g2.grievanceId, {
      decision: 'REJECT',
      reason: 'Confirmed separate pipe feeder by field check',
      expectedVersion: inc.version,
      idempotencyKey: rejectKey,
    })
    expect(replayed).toEqual(rejected)

    // Same idempotency key + different payload -> 409 CONFLICT
    await expect(
      env.incidents.decideMembership(env.officerD1Caller, inc.incidentId, g2.grievanceId, {
        decision: 'CONFIRM',
        reason: 'Changed mind',
        expectedVersion: inc.version,
        idempotencyKey: rejectKey,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Re-running candidate detection must NOT re-propose rejected pair
    const rescan = await env.incidents.detectCandidatesForGrievance(g2.grievanceId)
    expect(rescan.proposedIncidents).toHaveLength(0)
    expect(rescan.rejectedSkippedCount).toBe(1)

    // Confirm g1 in inc, then verify g1 cannot be confirmed in a second incident
    const confirmed = await env.incidents.decideMembership(env.officerD1Caller, inc.incidentId, g1.grievanceId, {
      decision: 'CONFIRM',
      reason: 'Primary report for incident cluster',
      expectedVersion: rejected.version,
      idempotencyKey: randomUUID(),
    })
    expect(confirmed.status).toBe('CONFIRMED')

    // Create a third grievance and propose a separate recurring incident with g1, then try to CONFIRM g1 there -> 409
    const g3 = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      description: 'Water pipe leaking heavily near Market Square again',
      submittedAt: '2026-12-30T09:00:00.000Z', // 10 days after g1 & 9 days after g2 -> RECURRING_INCIDENT
    })
    env.incidentStore.putGrievance(g3)
    const recProposal = await env.incidents.detectCandidatesForGrievance(g3.grievanceId)
    expect(recProposal.proposedIncidents).toHaveLength(1)
    const recInc = recProposal.proposedIncidents[0]!
    expect(recInc.kind).toBe('RECURRING_INCIDENT')

    await expect(
      env.incidents.decideMembership(env.officerD1Caller, recInc.incidentId, g1.grievanceId, {
        decision: 'CONFIRM',
        reason: 'Try double confirm',
        expectedVersion: recInc.version,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Verify individual grievances, timelines, and notifications are completely preserved
    const g1After = await env.grievances.getGrievanceDetail(env.citizenACaller, g1.grievanceId)
    const g2After = await env.grievances.getGrievanceDetail(env.citizenBCaller, g2.grievanceId)
    expect(g1After.grievanceId).toBe(g1.grievanceId)
    expect(g2After.grievanceId).toBe(g2.grievanceId)
    expect(g1After.reference).toBe(g1.reference)
    expect(g2After.reference).toBe(g2.reference)
    expect(g1After.status).toBe(g1.status)
    expect(g2After.status).toBe(g2.status)
    expect((await env.grievances.listTimeline(env.citizenACaller, g1.grievanceId, { limit: 20 })).items).toEqual(
      g1EventsBefore.items,
    )
    expect((await env.grievances.listTimeline(env.citizenBCaller, g2.grievanceId, { limit: 20 })).items).toEqual(
      g2EventsBefore.items,
    )
    expect((await env.grievances.listNotifications(env.citizenACaller, { limit: 20 })).items).toEqual(
      g1NotifsBefore.items,
    )
    expect((await env.grievances.listNotifications(env.citizenBCaller, { limit: 20 })).items).toEqual(
      g2NotifsBefore.items,
    )

    // Audit trail contains AI proposal + human reject + human confirm
    const audits = env.incidentStore.getAuditLogs()
    expect(audits.some(a => a.actor === 'AI_SYSTEM' && a.action === 'incident.candidate.propose' && a.outcome === 'REVIEW')).toBe(true)
    expect(audits.some(a => a.actor === 'officer' && a.action === 'incident.member.reject' && a.outcome === 'SUCCEEDED')).toBe(true)
    expect(audits.some(a => a.actor === 'officer' && a.action === 'incident.member.confirm' && a.outcome === 'SUCCEEDED')).toBe(true)
  })

  it('classifies both duplicate and recurring proposals symmetrically when earlier and later peers exist upfront', async () => {
    const env = setupEnvironment()
    const g1 = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      description: 'Water pipeline leaking near market square',
      submittedAt: '2026-12-20T10:00:00.000Z',
    })
    const g2 = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'nanded market square',
      description: 'Water pipeline leak flooding market square',
      submittedAt: '2026-12-21T10:00:00.000Z',
    })
    const g3 = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      description: 'Water pipeline leak returned near market square',
      submittedAt: '2026-12-29T10:00:00.000Z',
    })
    for (const g of [g1, g2, g3]) env.incidentStore.putGrievance(g)

    const proposal = await env.incidents.detectCandidatesForGrievance(g2.grievanceId)
    expect(proposal.proposedIncidents).toHaveLength(2)
    const dup = proposal.proposedIncidents.find(i => i.kind === 'DUPLICATE_CLUSTER')
    const rec = proposal.proposedIncidents.find(i => i.kind === 'RECURRING_INCIDENT')
    expect(dup?.members.map(m => m.grievanceId).sort()).toEqual([g1.grievanceId, g2.grievanceId].sort())
    expect(rec?.members.map(m => m.grievanceId).sort()).toEqual([g2.grievanceId, g3.grievanceId].sort())
  })

  it('enforces HTTP auth, role, department isolation, central unassigned review, and zero identity leakage', async () => {
    const env = setupEnvironment()

    const d1A = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      identityHiding: false,
      submittedAt: '2026-12-20T10:00:00.000Z',
    })
    const d1B = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: 'D001',
      broadLocation: 'Nanded, Market Square',
      identityHiding: false,
      submittedAt: '2026-12-21T10:00:00.000Z',
    })
    const unassignedA = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: null,
      broadLocation: 'Nanded, Old Bridge',
      submittedAt: '2026-12-20T10:00:00.000Z',
    })
    const unassignedB = makeOperationalGrievance({
      categoryId: 'C001',
      departmentId: null,
      broadLocation: 'Nanded, Old Bridge',
      submittedAt: '2026-12-21T10:00:00.000Z',
    })
    for (const g of [d1A, d1B, unassignedA, unassignedB]) env.incidentStore.putGrievance(g)
    const p1 = await env.incidents.detectCandidatesForGrievance(d1B.grievanceId)
    await env.incidents.detectCandidatesForGrievance(unassignedB.grievanceId)
    const d1IncidentId = p1.proposedIncidents[0]!.incidentId

    const server = env.app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    try {
      // 401 unauthenticated
      expect((await fetch(`${baseUrl}${routes.incidents.path}`)).status).toBe(401)

      // 403 citizen
      const citizenRes = await fetch(`${baseUrl}${routes.incidents.path}`, {
        headers: { Authorization: `Bearer ${makeToken(CITIZEN_A_ID)}` },
      })
      expect(citizenRes.status).toBe(403)

      // Officer D1 sees ONLY D1 incident (not unassigned), with zero identity/citizenId leakage
      const d1Res = await fetch(`${baseUrl}${routes.incidents.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}` },
      })
      expect(d1Res.status).toBe(200)
      const d1Json = routes.incidents.response.parse(await d1Res.json())
      expect(d1Json.data).toHaveLength(1)
      expect(d1Json.data[0]!.incidentId).toBe(d1IncidentId)
      const rawBody = JSON.stringify(d1Json)
      expect(rawBody).not.toContain(CITIZEN_A_ID)
      expect(rawBody).not.toContain('contactName')
      expect(rawBody).not.toContain('exactLocation')

      // Officer D2 sees zero incidents and gets 403 attempting to decide D1 incident
      const d2List = await fetch(`${baseUrl}${routes.incidents.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D2_ID)}` },
      })
      expect(d2List.status).toBe(200)
      expect(routes.incidents.response.parse(await d2List.json()).data).toHaveLength(0)

      const d2Decide = await fetch(
        `${baseUrl}/api/v1/incidents/${d1IncidentId}/members/${d1B.grievanceId}/decision`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${makeToken(OFFICER_D2_ID)}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            decision: 'CONFIRM',
            reason: 'Unauthorized cross-dept attempt',
            expectedVersion: 1,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(d2Decide.status).toBe(403)

      // Central reviewer officer sees unassigned incident
      const centralRes = await fetch(`${baseUrl}${routes.incidents.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_CENTRAL_ID)}` },
      })
      expect(centralRes.status).toBe(200)
      expect(routes.incidents.response.parse(await centralRes.json()).data).toHaveLength(1)

      // Admin sees both incidents and can confirm D1 membership via HTTP
      const adminList = await fetch(`${baseUrl}${routes.incidents.path}`, {
        headers: { Authorization: `Bearer ${makeToken(ADMIN_ID)}` },
      })
      expect(adminList.status).toBe(200)
      expect(routes.incidents.response.parse(await adminList.json()).data).toHaveLength(2)

      const adminDecide = await fetch(
        `${baseUrl}/api/v1/incidents/${d1IncidentId}/members/${d1B.grievanceId}/decision`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${makeToken(ADMIN_ID)}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            decision: 'CONFIRM',
            reason: 'Verified duplicate report from same locality',
            expectedVersion: 1,
            idempotencyKey: randomUUID(),
          }),
        },
      )
      expect(adminDecide.status).toBe(200)
      const decided = routes.member.response.parse(await adminDecide.json())
      expect(decided.data.status).toBe('CONFIRMED')
      expect(decided.data.version).toBe(2)
    } finally {
      server.close()
    }
  })
})
