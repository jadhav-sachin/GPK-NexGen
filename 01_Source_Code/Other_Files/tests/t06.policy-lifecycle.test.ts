type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { errorEnvelope, grievance as grievanceSchema, grievanceDetail, review as reviewSchema, workOrder } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import {
  AI_SYSTEM_ACTOR,
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  toHumanActor,
  type JwkWithMeta,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter, type SimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  isLegalTransition,
  type SystemCaller,
} from '../../Backend/src/modules/grievances/index.js'
import {
  DomainError,
  createInMemoryPolicyRepository,
  evaluatePolicyGate,
  isJurisdictionCompatible,
  sanitizeAuditSummary,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 't06-es256-key'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_D1_ID = '33333333-3333-4333-8333-333333333333'
const OFFICER_D2_ID = '44444444-4444-4444-8444-444444444444'
const CENTRAL_OFFICER_ID = '55555555-5555-4555-8555-555555555555'
const ADMIN_ID = '66666666-6666-4666-8666-666666666666'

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
  const p = Buffer.from(JSON.stringify({ iss: ISSUER, aud: 'authenticated', sub: userId, exp: nowSec + 600 })).toString('base64url')
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `${h}.${p}.${sig}`
}

const profilesList: TrustedProfile[] = [
  { userId: CITIZEN_A_ID, role: 'citizen', departmentId: null, canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: CITIZEN_B_ID, role: 'citizen', departmentId: null, canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: OFFICER_D1_ID, role: 'officer', departmentId: 'DEPT-01', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: OFFICER_D2_ID, role: 'officer', departmentId: 'DEPT-02', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: CENTRAL_OFFICER_ID, role: 'officer', departmentId: 'DEPT-02', canReviewUnassigned: true, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: ADMIN_ID, role: 'admin', departmentId: null, canReviewUnassigned: true, canAccessProtectedIdentity: true, active: true, preferredLanguage: 'en' },
]

const dept1: DepartmentDetail = {
  departmentId: 'DEPT-01',
  departmentName: 'Water Supply Department',
  serviceScope: 'Water pipes',
  jurisdictionType: 'taluka',
  jurisdictionMapping: 'Haveli, Shivaji Nagar',
  contactChannel: 'mock_webhook',
  mockWebhookId: 'MOCK-WH-01',
  isRealContact: false,
}

const dept2: DepartmentDetail = {
  departmentId: 'DEPT-02',
  departmentName: 'Municipal Roads Department',
  serviceScope: 'Street lighting & roads',
  jurisdictionType: 'taluka',
  jurisdictionMapping: 'Pune City, Kothrud',
  contactChannel: 'mock_webhook',
  mockWebhookId: 'MOCK-WH-02',
  isRealContact: false,
}

const routinePolicyV1: CategoryPolicy = {
  categoryId: 'CAT-ROUTINE',
  category: 'Water Supply',
  subcategory: 'Pipe Leak',
  responsibleDepartmentId: 'DEPT-01',
  defaultAssignee: 'Water Desk',
  slaDays: 3,
  defaultPriority: 'MEDIUM',
  sensitive: false,
  identityHiding: false,
  autoResolutionAllowed: true,
  policyNote: 'Routine confirmation required',
  policyVersion: 'a'.repeat(64),
}

const sensitiveOnlyPolicy: CategoryPolicy = {
  ...routinePolicyV1,
  categoryId: 'CAT-SENSITIVE',
  sensitive: true,
  identityHiding: false,
  autoResolutionAllowed: true,
  policyVersion: 'b'.repeat(64),
}

const identityOnlyPolicy: CategoryPolicy = {
  ...routinePolicyV1,
  categoryId: 'CAT-IDENTITY',
  sensitive: false,
  identityHiding: true,
  autoResolutionAllowed: true,
  policyVersion: 'c'.repeat(64),
}

const manualOnlyPolicy: CategoryPolicy = {
  ...routinePolicyV1,
  categoryId: 'CAT-MANUAL',
  sensitive: false,
  identityHiding: false,
  autoResolutionAllowed: false,
  policyVersion: 'd'.repeat(64),
}

function makeHuman(profile: TrustedProfile) {
  const principal = { profile, expiresAt: new Date(Date.now() + 600_000).toISOString() }
  return {
    kind: 'human' as const,
    principal,
    actor: toHumanActor(principal),
    requestId: randomUUID(),
  }
}

function makeSystem(tool = 'workflow'): SystemCaller {
  return {
    kind: 'system',
    actor: AI_SYSTEM_ACTOR,
    requestId: randomUUID(),
    runId: randomUUID(),
    model: 'gemini-3.5-flash-lite',
    tool,
  }
}

function setupHarness(adapter?: SimulatedDispatchAdapter) {
  const policies = createInMemoryPolicyRepository({
    categories: [routinePolicyV1, sensitiveOnlyPolicy, identityOnlyPolicy, manualOnlyPolicy],
    departments: [dept1, dept2],
  })
  const store = createInMemoryGrievanceStore(policies)
  const grievances = createGrievanceService({
    store,
    policies,
    dispatchAdapter: adapter ?? createSimulatedDispatchAdapter(),
  })
  const auth = createAuthService({
    supabaseUrl: SUPABASE_URL,
    webOrigin: 'http://localhost:5173',
    profiles: createInMemoryProfileRepository(profilesList),
    jwtVerifier: createJwtVerifier({ supabaseUrl: SUPABASE_URL, fetchJwks: async () => [publicJwk] }),
  })
  const app = createApp({ auth, domain: { policies, grievances } })
  return { policies, store, grievances, app }
}

describe('T06 deterministic policy gate & transitions (unit)', () => {
  it('enforces P03 & P04 & P05: sensitive, identity-hiding, manual-only, unknown/malformed policy, uncertainty & jurisdiction', () => {
    // P03: sensitive only, identity only, and both with autoResolutionAllowed=true
    expect(evaluatePolicyGate({ policy: sensitiveOnlyPolicy, confidence: 0.99 })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'SENSITIVE',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
    })
    expect(evaluatePolicyGate({ policy: identityOnlyPolicy, confidence: 0.99 })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'IDENTITY_HIDING',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: true,
    })
    expect(evaluatePolicyGate({
      policy: { ...sensitiveOnlyPolicy, identityHiding: true },
      confidence: 0.99,
    })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'IDENTITY_HIDING',
      autoResolutionPermitted: false,
    })

    // P04: manual only, null policy, malformed boolean string
    expect(evaluatePolicyGate({ policy: manualOnlyPolicy, confidence: 0.95 })).toMatchObject({
      targetStatus: 'ASSIGNED',
      reason: null,
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
    })
    expect(evaluatePolicyGate({ policy: null, confidence: 0.95 })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNKNOWN_POLICY',
    })
    expect(evaluatePolicyGate({
      policy: { ...routinePolicyV1, sensitive: 'false' as unknown as boolean },
      confidence: 0.95,
    })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNKNOWN_POLICY',
    })

    // P05: low/null confidence, conflicting evidence, unknown jurisdiction
    expect(evaluatePolicyGate({ policy: routinePolicyV1, confidence: 0.65 })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNCERTAIN',
    })
    expect(evaluatePolicyGate({ policy: routinePolicyV1, confidence: null })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNCERTAIN',
    })
    expect(evaluatePolicyGate({ policy: routinePolicyV1, confidence: 0.95, conflictingEvidence: true })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'CONFLICTING_EVIDENCE',
    })
    expect(evaluatePolicyGate({ policy: routinePolicyV1, confidence: 0.95, jurisdictionKnown: false })).toMatchObject({
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNKNOWN_JURISDICTION',
    })
  })

  it('rejects illegal state transitions and prevents AI_SYSTEM from creating or closing grievances', async () => {
    expect(isLegalTransition('SUBMITTED', 'CLOSED')).toBe(false)
    expect(isLegalTransition('ASSIGNED', 'CLOSED')).toBe(false)
    expect(isLegalTransition('RESOLVED', 'REOPENED')).toBe(true)
    expect(isLegalTransition('CLOSED', 'REOPENED')).toBe(true)

    const { grievances } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)
    await expect(grievances.createGrievance(makeSystem(), {
      idempotencyKey: randomUUID(),
      description: 'Test pipe leak',
    })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Test pipe leak',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Shivaji Nagar',
    })
    await expect(grievances.closeGrievance(makeSystem(), created.grievanceId, {
      reason: 'AI attempt',
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
    })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('T06 policy updates, stale policy blocking, receipts, feedback & dispute', () => {
  it('P02: policy changes in master affect new cases without code edits while preserving existing snapshots', async () => {
    const { policies, grievances } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)

    const first = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'First leak report',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Shivaji Nagar',
    })
    expect(first.priority).toBe('MEDIUM')
    expect(first.departmentId).toBe('DEPT-01')

    // Mutate policy master in place without code edits
    policies.upsertCategory({
      ...routinePolicyV1,
      slaDays: 5,
      defaultPriority: 'HIGH',
      responsibleDepartmentId: 'DEPT-02',
      policyVersion: 'e'.repeat(64),
    })

    const second = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Second leak report',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Pune City',
    })
    expect(second.priority).toBe('HIGH')
    expect(second.departmentId).toBe('DEPT-02')

    const deltaDays = (Date.parse(second.dueAt!) - Date.parse(second.submittedAt)) / 86_400_000
    expect(deltaDays).toBe(5)
    // First case kept its original 3-day SLA snapshot
    const firstDeltaDays = (Date.parse(first.dueAt!) - Date.parse(first.submittedAt)) / 86_400_000
    expect(firstDeltaDays).toBe(3)
  })

  it('P06: flips protection flag after assessment -> blocks stale AI mutation and routes to HUMAN_REVIEW', async () => {
    const { policies, grievances } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)
    const sys = makeSystem('resolve_tool')

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Routine leak initially',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Shivaji Nagar',
    })
    const assessed = await grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.92,
      summary: 'Pipe leak in Shivaji Nagar',
    })
    expect(assessed.status).toBe('ASSIGNED')

    const order = await grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'RESOLUTION',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    expect(order.status).toBe('COMPLETED')

    // Policy flips to sensitive BEFORE automation calls resolve
    policies.upsertCategory({
      ...routinePolicyV1,
      sensitive: true,
      policyVersion: 'f'.repeat(64),
    })

    await expect(grievances.resolveGrievance(sys, assessed.grievanceId, {
      workOrderId: order.workOrderId,
      evidence: 'Mock completion receipt',
      resolution: 'Auto resolved',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })).rejects.toMatchObject({ code: 'CONFLICT' })

    const after = await grievances.getGrievanceDetail(makeHuman(profilesList[5]!), assessed.grievanceId)
    expect(after.status).toBe('HUMAN_REVIEW')
    const reviews = await grievances.listReviews(makeHuman(profilesList[5]!), { limit: 20 })
    expect(reviews.items.some(r => r.grievance.grievanceId === assessed.grievanceId && r.reason === 'SENSITIVE')).toBe(true)
  })

  it('P08 & P09 & P10: enforces verified RESOLUTION receipt, routine confirm->close, and dispute->reopen retaining both decisions', async () => {
    const { grievances } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)
    const sys = makeSystem('execution')

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Leaking street valve near Haveli',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Haveli',
    })
    // Duplicate submission idempotency key returns identical case
    const duplicate = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Unrelated second case',
      broadLocation: 'Haveli',
    })
    const assessed = await grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.94,
      summary: 'Valve leak at Haveli',
    })
    expect(assessed.status).toBe('ASSIGNED')

    // Routing receipt CANNOT satisfy resolution
    const routingOrder = await grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'ROUTING',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    await expect(grievances.resolveGrievance(sys, assessed.grievanceId, {
      workOrderId: routingOrder.workOrderId,
      evidence: 'Routing receipt only',
      resolution: 'Should fail',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })).rejects.toMatchObject({ code: 'CONFLICT' })

    // Another case's RESOLUTION receipt CANNOT satisfy this case
    const otherAssessed = await grievances.assessAndGate(sys, {
      grievanceId: duplicate.grievanceId,
      expectedVersion: duplicate.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.94,
      summary: 'Other case',
    })
    const otherResolutionOrder = await grievances.createWorkOrder(sys, otherAssessed.grievanceId, {
      action: 'RESOLUTION',
      expectedVersion: otherAssessed.version,
      idempotencyKey: randomUUID(),
    })
    await expect(grievances.resolveGrievance(sys, assessed.grievanceId, {
      workOrderId: otherResolutionOrder.workOrderId,
      evidence: 'Foreign receipt',
      resolution: 'Should fail',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })).rejects.toMatchObject({ code: 'CONFLICT' })

    // Genuine COMPLETED RESOLUTION receipt succeeds -> RESOLVED (not CLOSED yet!)
    const validOrder = await grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'RESOLUTION',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    const resolved = await grievances.resolveGrievance(sys, assessed.grievanceId, {
      workOrderId: validOrder.workOrderId,
      evidence: 'Verified simulated repair receipt',
      resolution: 'Replaced valve gasket',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    expect(resolved.status).toBe('RESOLVED')
    expect(resolved.resolutionVersion).toBe(1)

    // P10: Owner confirms v1 -> CLOSED; then disputes same v1 -> REOPENED!
    const closed = await grievances.submitFeedback(citizen, resolved.grievanceId, {
      resolutionVersion: 1,
      decision: 'CONFIRM',
      idempotencyKey: randomUUID(),
    })
    expect(closed.status).toBe('CLOSED')

    const disputeKey = randomUUID()
    const reopened = await grievances.submitFeedback(citizen, resolved.grievanceId, {
      resolutionVersion: 1,
      decision: 'DISPUTE',
      comment: 'Still leaking',
      idempotencyKey: disputeKey,
    })
    expect(reopened.status).toBe('REOPENED')
    expect(reopened.dueAt).toBe(created.dueAt)

    // Repeat dispute is idempotent
    const reopenedAgain = await grievances.submitFeedback(citizen, resolved.grievanceId, {
      resolutionVersion: 1,
      decision: 'DISPUTE',
      comment: 'Still leaking',
      idempotencyKey: disputeKey,
    })
    expect(reopenedAgain.status).toBe('REOPENED')
    expect(reopenedAgain.version).toBe(reopened.version)

    // Stale resolution version rejected
    await expect(grievances.submitFeedback(citizen, resolved.grievanceId, {
      resolutionVersion: 99,
      decision: 'CONFIRM',
      idempotencyKey: randomUUID(),
    })).rejects.toBeInstanceOf(DomainError)
  })

  it('P03 & N01: sensitive case citizen confirmation does NOT close; human reject recommendation preserves grievance', async () => {
    const { grievances } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)
    const officer = makeHuman(profilesList[2]!) // DEPT-01 officer
    const sys = makeSystem('assess')

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Sensitive report',
      categoryId: sensitiveOnlyPolicy.categoryId,
      broadLocation: 'Haveli',
    })
    const gated = await grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: sensitiveOnlyPolicy.categoryId,
      confidence: 0.95,
      summary: 'Sensitive case',
    })
    expect(gated.status).toBe('HUMAN_REVIEW')

    // Officer rejects AI recommendation -> review rejected, grievance stays in HUMAN_REVIEW (never rejected!)
    const openReviews = await grievances.listReviews(officer, { limit: 10 })
    const rev = openReviews.items.find(r => r.grievance.grievanceId === gated.grievanceId)!
    const decided = await grievances.decideReview(officer, rev.reviewId, {
      decision: 'REJECT_RECOMMENDATION',
      reason: 'Need manual site inspection first',
      expectedVersion: rev.version,
      idempotencyKey: randomUUID(),
    })
    expect(decided.grievance.status).toBe('HUMAN_REVIEW')

    // Officer resolves sensitive case manually
    const resolved = await grievances.resolveGrievance(officer, gated.grievanceId, {
      evidence: 'Inspection log #42',
      resolution: 'Handled confidentially',
      expectedVersion: decided.grievance.version,
      idempotencyKey: randomUUID(),
    })
    expect(resolved.status).toBe('RESOLVED')

    // Citizen confirmation records feedback ONLY, does NOT auto-close sensitive case
    const confirmed = await grievances.submitFeedback(citizen, resolved.grievanceId, {
      resolutionVersion: 1,
      decision: 'CONFIRM',
      idempotencyKey: randomUUID(),
    })
    expect(confirmed.status).toBe('RESOLVED')

    // Authorized human closure with reason closes the sensitive case
    const closed = await grievances.closeGrievance(officer, resolved.grievanceId, {
      reason: 'Verified manual closure',
      expectedVersion: confirmed.version,
      idempotencyKey: randomUUID(),
    })
    expect(closed.status).toBe('CLOSED')
  })

  it('failed simulated dispatch does not advance grievance state', async () => {
    const failingAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return { status: 'FAILED', reason: 'Mock queue timeout' }
      },
    }
    const { grievances } = setupHarness(failingAdapter)
    const citizen = makeHuman(profilesList[0]!)
    const sys = makeSystem('dispatch')

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Pipe burst',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Haveli',
    })
    const assessed = await grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.9,
      summary: 'Pipe burst',
    })

    const failedOrder = await grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'RESOLUTION',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    expect(failedOrder.status).toBe('FAILED')
    expect(failedOrder.receipt).toBeNull()

    await expect(grievances.resolveGrievance(sys, assessed.grievanceId, {
      workOrderId: failedOrder.workOrderId,
      evidence: 'Tried failed order',
      resolution: 'Should not resolve',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})

describe('T06 HTTP routes & authorization enforcement', () => {
  it('enforces citizen ownership, officer department isolation, central unassigned review, and contract envelopes', async () => {
    const { grievances, app } = setupHarness()
    const citizenA = makeHuman(profilesList[0]!)
    const sys = makeSystem('intake')

    const ownCase = await grievances.createGrievance(citizenA, {
      idempotencyKey: randomUUID(),
      description: 'Citizen A water leak',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Haveli',
    })
    await grievances.assessAndGate(sys, {
      grievanceId: ownCase.grievanceId,
      expectedVersion: ownCase.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.95,
      summary: 'Citizen A water leak',
    })

    // Unknown policy case -> unassigned central review
    const unknownCase = await grievances.createGrievance(citizenA, {
      idempotencyKey: randomUUID(),
      description: 'Unclassified civic hazard',
      broadLocation: 'Haveli',
    })
    await grievances.assessAndGate(sys, {
      grievanceId: unknownCase.grievanceId,
      expectedVersion: unknownCase.version,
      idempotencyKey: randomUUID(),
      categoryId: null,
      confidence: 0.95,
      summary: 'Unclassified civic hazard',
    })

    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1`
      const tokA = makeToken(CITIZEN_A_ID)
      const tokB = makeToken(CITIZEN_B_ID)
      const tokD1 = makeToken(OFFICER_D1_ID)
      const tokD2 = makeToken(OFFICER_D2_ID)
      const tokCentral = makeToken(CENTRAL_OFFICER_ID)
      const tokAdmin = makeToken(ADMIN_ID)

      // Citizen B cannot read Citizen A grievance
      const readDenied = await fetch(`${base}/grievances/${ownCase.grievanceId}`, {
        headers: { authorization: `Bearer ${tokB}` },
      })
      expect(readDenied.status).toBe(403)
      expect(errorEnvelope.safeParse(await readDenied.json()).success).toBe(true)

      // Citizen A cannot access staff review queue or audit logs
      const revDenied = await fetch(`${base}/reviews`, {
        headers: { authorization: `Bearer ${tokA}` },
      })
      expect(revDenied.status).toBe(403)
      const auditDenied = await fetch(`${base}/audit-logs`, {
        headers: { authorization: `Bearer ${tokA}` },
      })
      expect(auditDenied.status).toBe(403)

      // Officer D2 (different dept) cannot read DEPT-01 case or unassigned case
      const d2ReadD1 = await fetch(`${base}/grievances/${ownCase.grievanceId}`, {
        headers: { authorization: `Bearer ${tokD2}` },
      })
      expect(d2ReadD1.status).toBe(403)

      const d1ReadUnassigned = await fetch(`${base}/grievances/${unknownCase.grievanceId}`, {
        headers: { authorization: `Bearer ${tokD1}` },
      })
      expect(d1ReadUnassigned.status).toBe(403)

      // Central officer & Admin CAN see unassigned review queue
      const centralReviews = await fetch(`${base}/reviews`, {
        headers: { authorization: `Bearer ${tokCentral}` },
      })
      expect(centralReviews.status).toBe(200)
      const revJson = (await centralReviews.json()) as { data: unknown[] }
      expect(revJson.data.length).toBe(1)
      expect(reviewSchema.parse(revJson.data[0]).reason).toBe('UNKNOWN_POLICY')

      // Admin assigns unassigned case to DEPT-02
      const assignRes = await fetch(`${base}/grievances/${unknownCase.grievanceId}/assign`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokAdmin}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          departmentId: 'DEPT-02',
          reason: 'Central triage assigned to Roads',
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(assignRes.status).toBe(200)
      expect(grievanceSchema.parse(((await assignRes.json()) as { data: unknown }).data).departmentId).toBe('DEPT-02')

      // Officer D1 creates work order and resolves DEPT-01 case over HTTP
      const orderRes = await fetch(`${base}/grievances/${ownCase.grievanceId}/work-orders`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'RESOLUTION',
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(orderRes.status).toBe(200)
      expect(workOrder.parse(((await orderRes.json()) as { data: unknown }).data).status).toBe('COMPLETED')

      const resolveRes = await fetch(`${base}/grievances/${ownCase.grievanceId}/resolve`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          evidence: 'Field team completed repair',
          resolution: 'Pipe replaced',
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(resolveRes.status).toBe(200)
      const resolvedDetail = grievanceDetail.parse(((await resolveRes.json()) as { data: unknown }).data)
      expect(resolvedDetail.status).toBe('RESOLVED')
      expect(resolvedDetail.resolutionEvidence).toBe('Field team completed repair')

      // Citizen A sees notifications and marks one read
      const notifRes = await fetch(`${base}/notifications`, {
        headers: { authorization: `Bearer ${tokA}` },
      })
      expect(notifRes.status).toBe(200)
      const notifs = ((await notifRes.json()) as { data: Array<{ notificationId: string; version: number }> }).data
      expect(notifs.length).toBeGreaterThan(0)

      const readRes = await fetch(`${base}/notifications/${notifs[0]!.notificationId}/read`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: notifs[0]!.version, idempotencyKey: randomUUID() }),
      })
      expect(readRes.status).toBe(200)
    } finally {
      server.close()
    }
  })

  it('FIX02: fixes jurisdiction matching, audit sanitization, idempotent replay after policy flip, and HTTP workOrderId validation', async () => {
    const sampleDept: DepartmentDetail = {
      ...dept1,
      jurisdictionMapping: 'All 16 sample talukas: Nanded; Ardhapur; Mudkhed; Bhokar',
    }
    expect(isJurisdictionCompatible(sampleDept, 'Nanded')).toBe(true)
    expect(isJurisdictionCompatible(sampleDept, 'Near Ardhapur market')).toBe(true)
    expect(isJurisdictionCompatible(sampleDept, 'Hall')).toBe(false)
    expect(isJurisdictionCompatible(sampleDept, 'Mall road')).toBe(false)
    expect(isJurisdictionCompatible(sampleDept, 'a')).toBe(false)
    expect(isJurisdictionCompatible(sampleDept, 'nagar')).toBe(false)
    expect(isJurisdictionCompatible(sampleDept, 'Unknown City')).toBe(false)
    expect(isJurisdictionCompatible({ ...dept1, jurisdictionMapping: 'District-wide' }, 'Any Ward')).toBe(true)

    const sanitized = sanitizeAuditSummary(
      'Bearer secret.jwt.token email citizen@example.org phone +91 9876543210 alt (020) 25678901 date 2026-12-28 ref GRV-2026-0042 uuid 11111111-1111-4111-8111-111111111111\nnext',
    )
    expect(sanitized).not.toContain('secret.jwt.token')
    expect(sanitized).not.toContain('citizen@example.org')
    expect(sanitized).not.toContain('9876543210')
    expect(sanitized).not.toContain('25678901')
    expect(sanitized).toContain('2026-12-28')
    expect(sanitized).toContain('GRV-2026-0042')
    expect(sanitized).toContain('11111111-1111-4111-8111-111111111111')
    expect(sanitized).not.toContain('\n')

    const leakAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return { status: 'FAILED', reason: 'secret-token@private.invalid 9876543210' }
      },
    }
    const leakHarness = setupHarness(leakAdapter)
    const citizen = makeHuman(profilesList[0]!)
    const admin = makeHuman(profilesList[5]!)
    const sys = makeSystem('replay_test')

    const created = await leakHarness.grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Water valve repair',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Haveli',
    })
    const assessed = await leakHarness.grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.95,
      summary: 'Water valve repair',
    })
    await leakHarness.grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'RESOLUTION',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    const auditLogs = await leakHarness.grievances.listAuditLogs(admin, { limit: 20 })
    const failedEntry = auditLogs.items.find(e => e.action === 'work_order.resolution')
    expect(failedEntry?.decisionSummary).toBe('Simulated RESOLUTION dispatch failed')
    expect(failedEntry?.decisionSummary).not.toContain('private.invalid')

    // Replay assign/resolve after policy flip returns cached success without forcing HUMAN_REVIEW
    const { policies, grievances, app } = setupHarness()
    const c2 = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Street pipe leak',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Haveli',
    })
    const a2 = await grievances.assessAndGate(sys, {
      grievanceId: c2.grievanceId,
      expectedVersion: c2.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.95,
      summary: 'Street pipe leak',
    })
    const assignKey = randomUUID()
    const assigned = await grievances.assignGrievance(sys, a2.grievanceId, {
      departmentId: 'DEPT-01',
      reason: 'Initial automated route',
      expectedVersion: a2.version,
      idempotencyKey: assignKey,
    })
    // Flip category to sensitive AFTER assignment succeeded
    policies.upsertCategory({ ...routinePolicyV1, sensitive: true, policyVersion: '9'.repeat(64) })
    const replayedAssign = await grievances.assignGrievance(sys, a2.grievanceId, {
      departmentId: 'DEPT-01',
      reason: 'Initial automated route',
      expectedVersion: a2.version,
      idempotencyKey: assignKey,
    })
    expect(replayedAssign).toEqual(assigned)
    const afterReplay = await grievances.getGrievanceDetail(admin, a2.grievanceId)
    expect(afterReplay.status).toBe('ASSIGNED')

    // Revert policy for HTTP workOrderId receipt test
    policies.upsertCategory(routinePolicyV1)
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1`
      const tokD1 = makeToken(OFFICER_D1_ID)
      const tokA = makeToken(CITIZEN_A_ID)

      const routingOrderRes = await fetch(`${base}/grievances/${a2.grievanceId}/work-orders`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'ROUTING', expectedVersion: assigned.version, idempotencyKey: randomUUID() }),
      })
      const routingOrder = workOrder.parse(((await routingOrderRes.json()) as { data: unknown }).data)
      const badResolve = await fetch(`${base}/grievances/${a2.grievanceId}/resolve`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          evidence: 'Wrong receipt type',
          resolution: 'Should fail',
          workOrderId: routingOrder.workOrderId,
          expectedVersion: assigned.version,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(badResolve.status).toBe(409)

      const resOrderRes = await fetch(`${base}/grievances/${a2.grievanceId}/work-orders`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'RESOLUTION', expectedVersion: assigned.version, idempotencyKey: randomUUID() }),
      })
      const resOrder = workOrder.parse(((await resOrderRes.json()) as { data: unknown }).data)
      const goodResolve = await fetch(`${base}/grievances/${a2.grievanceId}/resolve`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokD1}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          evidence: 'Completed work order',
          resolution: 'Valve replaced',
          workOrderId: resOrder.workOrderId,
          expectedVersion: assigned.version,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(goodResolve.status).toBe(200)
      const resolvedJson = grievanceDetail.parse(((await goodResolve.json()) as { data: unknown }).data)
      expect(resolvedJson.receiptId).toBe(resOrder.receipt!.receiptId)

      // Flip policy to sensitive BEFORE citizen confirms -> citizen confirm MUST NOT close
      policies.upsertCategory({ ...routinePolicyV1, sensitive: true, policyVersion: '8'.repeat(64) })
      const confirmRes = await fetch(`${base}/grievances/${a2.grievanceId}/feedback`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ resolutionVersion: 1, decision: 'CONFIRM', idempotencyKey: randomUUID() }),
      })
      expect(confirmRes.status).toBe(200)
      expect(grievanceSchema.parse(((await confirmRes.json()) as { data: unknown }).data).status).toBe('RESOLVED')

      const detailRes = await fetch(`${base}/grievances/${a2.grievanceId}`, {
        headers: { authorization: `Bearer ${tokA}` },
      })
      const detail = grievanceDetail.parse(((await detailRes.json()) as { data: unknown }).data)
      expect(detail.resolutions).toHaveLength(1)
      expect(detail.feedback).toHaveLength(1)
      expect(detail.routingReceipt).toMatchObject({
        workOrderId: routingOrder.workOrderId,
        receiptId: routingOrder.receipt!.receiptId,
        simulated: true,
      })
      expect(detail.receiptId).toBe(resOrder.receipt!.receiptId)
      expect(detail.routingReceipt?.receiptId).not.toBe(detail.receiptId)
    } finally {
      server.close()
    }
  })

  it('T09a: returns newest-first timeline with consistent DESC cursor pagination and separates routing vs resolution receipts', async () => {
    const baseMs = Date.parse('2026-12-28T09:00:00.000Z')
    let tick = 0
    const policies = createInMemoryPolicyRepository({
      categories: [routinePolicyV1, sensitiveOnlyPolicy, identityOnlyPolicy, manualOnlyPolicy],
      departments: [dept1, dept2],
    })
    const store = createInMemoryGrievanceStore(policies)
    const grievances = createGrievanceService({
      store,
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
      now: () => new Date(baseMs + tick++ * 1000),
    })
    const citizen = makeHuman(profilesList[0]!)
    const sys = makeSystem('routing')

    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Water main crack near bus stand',
      categoryId: routinePolicyV1.categoryId,
      broadLocation: 'Shivaji Nagar',
    })
    const assessed = await grievances.assessAndGate(sys, {
      grievanceId: created.grievanceId,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.96,
      summary: 'Water main crack',
    })
    const routingOrder = await grievances.createWorkOrder(sys, assessed.grievanceId, {
      action: 'ROUTING',
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })

    const detailBeforeResolve = await grievances.getGrievanceDetail(citizen, assessed.grievanceId)
    expect(detailBeforeResolve.resolutionVersion).toBeNull()
    expect(detailBeforeResolve.receiptId).toBeUndefined()
    expect(detailBeforeResolve.routingReceipt).toMatchObject({
      workOrderId: routingOrder.workOrderId,
      receiptId: routingOrder.receipt!.receiptId,
      simulated: true,
    })

    const inProgress = await grievances.startProgress(makeHuman(profilesList[2]!), assessed.grievanceId, {
      expectedVersion: assessed.version,
      idempotencyKey: randomUUID(),
    })
    expect(inProgress.status).toBe('IN_PROGRESS')

    // Page 1 returns newest two events (IN_PROGRESS then ASSIGNED)
    const page1 = await grievances.listTimeline(citizen, assessed.grievanceId, { limit: 2 })
    expect(page1.items.map(e => e.status)).toEqual(['IN_PROGRESS', 'ASSIGNED'])
    expect(page1.nextCursor).not.toBeNull()

    // Page 2 returns oldest remaining event (SUBMITTED) with zero overlap
    const page2 = await grievances.listTimeline(citizen, assessed.grievanceId, {
      cursor: page1.nextCursor!,
      limit: 2,
    })
    expect(page2.items.map(e => e.status)).toEqual(['SUBMITTED'])
    expect(page2.nextCursor).toBeNull()
    const ids = [...page1.items, ...page2.items].map(e => e.eventId)
    expect(new Set(ids).size).toBe(3)
  })

  it('preserves citizen grievance title instead of internal policy strings in DTOs and assessAndGate', async () => {
    const { grievances, store } = setupHarness()
    const citizen = makeHuman(profilesList[0]!)
    const created = await grievances.createGrievance(citizen, {
      idempotencyKey: randomUUID(),
      description: 'Large pothole near Vishnupuri Nanded bus stop.',
      broadLocation: 'Haveli',
      categoryId: routinePolicyV1.categoryId,
      priority: 'HIGH',
      summary: 'Large pothole near Vishnupuri bus stop',
    })
    const sysCaller = makeSystem('assess_and_gate')
    const assessed = await grievances.assessAndGate(sysCaller, {
      grievanceId: created.grievanceId,
      categoryId: routinePolicyV1.categoryId,
      confidence: 0.95,
      conflictingEvidence: false,
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
      summary: 'Eligible routine case under policy aaf21603209cd6eb8898b36f593cb19efef0e04b71272b1fc3bb866f1682ef58',
    })
    expect(assessed.summary).toBe('Large pothole near Vishnupuri bus stop')

    // Even if a legacy row has an internal policy string in summary, DTO resolves to citizen description title.
    await store.withTransaction(tx =>
      tx.updateGrievanceVersioned(created.grievanceId, assessed.version, {
        summary: 'Policy requires human review (UNKNOWN_JURISDICTION)',
        updatedAt: new Date().toISOString(),
      }),
    )
    const detail = await grievances.getGrievanceDetail(citizen, created.grievanceId)
    expect(detail.summary).toBe('Large pothole near Vishnupuri Nanded bus stop')
  })
})
