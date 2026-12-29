import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { createApp } from '../apps/api/src/app.js'
import {
  createAssignmentOrchestrator,
  createInMemoryRunStore,
  deriveStepKey,
} from '../apps/api/src/ai/workflow/index.js'
import { createFallbackIntakeExtractor } from '../apps/api/src/ai/intake/index.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  toHumanActor,
  type TrustedPrincipal,
  type TrustedProfile,
} from '../apps/api/src/modules/auth/index.js'
import {
  createSimulatedDispatchAdapter,
  type SimulatedDispatchAdapter,
} from '../apps/api/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
} from '../apps/api/src/modules/grievances/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../apps/api/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../apps/api/src/modules/policy/index.js'

const POLICY_V1 = 'a'.repeat(64)
const POLICY_V2 = 'b'.repeat(64)

const DEPT_ROUTINE: DepartmentDetail = {
  departmentId: 'DEPT-T08A-1',
  departmentName: 'Water Supply Dept',
  serviceScope: 'Water supply and pipeline maintenance',
  jurisdictionType: 'Taluka',
  jurisdictionMapping: 'Nanded, Ardhapur',
  contactChannel: 'internal_mock_water',
  mockWebhookId: 'MOCK-WH-01',
  isRealContact: false,
}

const DEPT_OTHER: DepartmentDetail = {
  departmentId: 'DEPT-T08A-2',
  departmentName: 'Roads Dept',
  serviceScope: 'Road repairs',
  jurisdictionType: 'Taluka',
  jurisdictionMapping: 'Nanded',
  contactChannel: 'internal_mock_roads',
  mockWebhookId: 'MOCK-WH-02',
  isRealContact: false,
}

function makePolicy(overrides: Partial<CategoryPolicy> = {}): CategoryPolicy {
  return {
    categoryId: 'CAT-T08A-ROUTINE',
    category: 'Water Supply',
    subcategory: 'Pipe Leak',
    responsibleDepartmentId: DEPT_ROUTINE.departmentId,
    defaultAssignee: 'Water Desk',
    slaDays: 3,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Routine policy',
    policyVersion: POLICY_V1,
    ...overrides,
  }
}

const citizenA: TrustedProfile = {
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}

const citizenB: TrustedProfile = {
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}

const officerDept1: TrustedProfile = {
  userId: '33333333-3333-4333-8333-333333333333',
  role: 'officer',
  departmentId: DEPT_ROUTINE.departmentId,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}

const officerDept2: TrustedProfile = {
  userId: '44444444-4444-4444-8444-444444444444',
  role: 'officer',
  departmentId: DEPT_OTHER.departmentId,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}

const centralAdmin: TrustedProfile = {
  userId: '55555555-5555-4555-8555-555555555555',
  role: 'admin',
  departmentId: null,
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}

function asCaller(profile: TrustedProfile) {
  const principal: TrustedPrincipal = {
    profile,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  }
  return {
    kind: 'human' as const,
    principal,
    actor: toHumanActor(principal),
    requestId: randomUUID(),
  }
}

function buildHarness(options: {
  categories?: CategoryPolicy[]
  dispatchAdapter?: SimulatedDispatchAdapter
  confidence?: number | null
  now?: () => Date
} = {}) {
  const categories = options.categories ?? [
    makePolicy(),
    makePolicy({
      categoryId: 'CAT-T08A-SENSITIVE',
      category: 'Safety',
      subcategory: 'Harassment',
      sensitive: true,
      autoResolutionAllowed: false,
    }),
    makePolicy({
      categoryId: 'CAT-T08A-HIDDEN',
      category: 'Integrity',
      subcategory: 'Whistleblower',
      identityHiding: true,
      autoResolutionAllowed: false,
    }),
  ]
  const policies = createInMemoryPolicyRepository({
    categories,
    departments: [DEPT_ROUTINE, DEPT_OTHER],
  })
  const grievanceStore = createInMemoryGrievanceStore()
  const runs = createInMemoryRunStore()
  const dispatchAdapter = options.dispatchAdapter ?? createSimulatedDispatchAdapter({ ...(options.now ? { now: options.now } : {}) })
  const grievances = createGrievanceService({
    store: grievanceStore,
    policies,
    dispatchAdapter,
    ...(options.now ? { now: options.now } : {}),
  })
  const conversations = createInMemoryConversationStore()
  const intake = createIntakeService({
    store: conversations,
    policies,
    grievances,
    extractor: createFallbackIntakeExtractor(),
    runs,
    resolveRunCheckpoint: () => ({ confidence: 'confidence' in options ? (options.confidence ?? null) : 0.92 }),
    ...(options.now ? { now: options.now } : {}),
  })
  const orchestrator = createAssignmentOrchestrator({
    runs,
    grievances,
    policies,
    leaseOwner: 'worker-a',
    leaseDurationMs: 10_000,
    ...(options.now ? { now: options.now } : {}),
  })

  return { policies, grievanceStore, runs, grievances, intake, orchestrator }
}

describe('T08a durable assignment orchestration', () => {
  it('persists one authorized simulated assignment with policy version, idempotent receipt, and correlated events (stopping before resolution)', async () => {
    const h = buildHarness({ confidence: 0.92 })
    const caller = asCaller(citizenA)

    const { conversationId } = await h.intake.startConversation(caller, {
      language: 'en',
      idempotencyKey: randomUUID(),
    })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: {
        description: 'Major water pipe leak near public school',
        categoryId: 'CAT-T08A-ROUTINE',
        location: 'Nanded',
        urgency: 'HIGH',
      },
    })

    const confirmKey = randomUUID()
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        h.intake.confirmDraft(caller, conversationId, {
          draftVersion: edited.draftVersion,
          idempotencyKey: confirmKey,
        }),
      ),
    )
    const first = results[0]!
    for (const dup of results.slice(1)) {
      expect(dup).toEqual(first)
    }

    // Reusing same key with different draftVersion conflicts.
    await expect(
      h.intake.confirmDraft(caller, conversationId, {
        draftVersion: edited.draftVersion + 1,
        idempotencyKey: confirmKey,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    const runBefore = await h.runs.getRun(first.runId)
    expect(runBefore?.state).toBe('PENDING')
    expect(runBefore?.grievanceId).toBe(first.grievanceId)
    expect(runBefore?.policyVersion).toBe(POLICY_V1)

    const outcome = await h.orchestrator.processNext()
    expect(outcome).toMatchObject({
      status: 'ASSIGNED',
      runId: first.runId,
      grievanceId: first.grievanceId,
      departmentId: DEPT_ROUTINE.departmentId,
      policyVersion: POLICY_V1,
    })

    // Queue is now idle — second worker run processes nothing.
    expect(await h.orchestrator.processNext()).toEqual({ status: 'IDLE' })

    const detail = await h.grievances.getGrievanceDetail(asCaller(officerDept1), first.grievanceId)
    expect(detail.status).toBe('ASSIGNED')
    expect(detail.departmentId).toBe(DEPT_ROUTINE.departmentId)
    expect(detail.resolution).toBeNull()

    const runAfter = await h.runs.getRun(first.runId)
    expect(runAfter?.state).toBe('SUCCEEDED')
    expect(runAfter?.checkpoint.receiptId).toBeTruthy()
    expect(runAfter?.checkpoint.workOrderId).toBeTruthy()

    const events = await h.runs.listRunEvents(first.runId)
    expect(events.map(e => [e.sequence, e.step, e.state])).toEqual([
      [1, 'INTAKE', 'SUCCEEDED'],
      [2, 'POLICY', 'SUCCEEDED'],
      [3, 'EXECUTION', 'SUCCEEDED'],
    ])
    expect(events[2]?.evidenceIds).toEqual([runAfter?.checkpoint.receiptId])

    const tools = await h.runs.listToolExecutions(first.runId)
    expect(tools.map(t => [t.tool, t.outcome])).toEqual([
      ['assess_and_gate', 'SUCCEEDED'],
      ['create_work_order', 'SUCCEEDED'],
    ])

    // Correlated audit entries exist under AI_SYSTEM with the same runId.
    const audit = await h.grievances.listAuditLogs(asCaller(centralAdmin), { limit: 50 })
    const runAudits = audit.items.filter(a => a.runId === first.runId)
    expect(runAudits.some(a => a.actor === 'AI_SYSTEM' && a.action === 'grievance.assess_gate' && a.policyVersion === POLICY_V1)).toBe(true)
    expect(runAudits.some(a => a.actor === 'AI_SYSTEM' && a.action === 'work_order.routing' && a.outcome === 'SUCCEEDED')).toBe(true)
  })

  it('routes failed dispatch to HUMAN_REVIEW (FAILED_ACTION) with no success receipt', async () => {
    const failingAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return { status: 'FAILED', reason: 'mock_downstream_timeout' }
      },
    }
    const h = buildHarness({ dispatchAdapter: failingAdapter, confidence: 0.9 })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Water leak test', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })
    const outcome = await h.orchestrator.processNext()
    expect(outcome).toMatchObject({ status: 'REVIEW', reason: 'FAILED_ACTION', runId: sub.runId })

    const detail = await h.grievances.getGrievanceDetail(asCaller(centralAdmin), sub.grievanceId)
    expect(detail.status).toBe('HUMAN_REVIEW')
    const run = await h.runs.getRun(sub.runId)
    expect(run?.state).toBe('REVIEW')
    expect(run?.checkpoint.receiptId).toBeNull()
    expect(run?.checkpoint.outcome).toBe('FAILED_DISPATCH')

    const tools = await h.runs.listToolExecutions(sub.runId)
    expect(tools.at(-1)).toMatchObject({ tool: 'create_work_order', outcome: 'FAILED' })

    const reviews = await h.grievances.listReviews(asCaller(centralAdmin), { limit: 20 })
    expect(reviews.items.some(r => r.grievance.grievanceId === sub.grievanceId && r.reason === 'FAILED_ACTION')).toBe(true)
  })

  it('routes sensitive, identity-hiding, unknown policy, and low-confidence cases safely to HUMAN_REVIEW without creating work orders', async () => {
    const cases: Array<{ label: string; categoryId: string | null; location: string | null; confidence: number | null; expectedReason: string }> = [
      { label: 'sensitive', categoryId: 'CAT-T08A-SENSITIVE', location: 'Nanded', confidence: 0.99, expectedReason: 'SENSITIVE' },
      { label: 'identity_hiding', categoryId: 'CAT-T08A-HIDDEN', location: 'Nanded', confidence: 0.99, expectedReason: 'IDENTITY_HIDING' },
      { label: 'unknown_policy', categoryId: null, location: 'Nanded', confidence: 0.99, expectedReason: 'UNKNOWN_POLICY' },
      { label: 'unknown_jurisdiction', categoryId: 'CAT-T08A-ROUTINE', location: null, confidence: 0.99, expectedReason: 'UNKNOWN_JURISDICTION' },
      { label: 'uncertain_confidence', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', confidence: null, expectedReason: 'UNCERTAIN' },
    ]

    for (const tc of cases) {
      let dispatchCalls = 0
      const adapter: SimulatedDispatchAdapter = {
        async dispatch() {
          dispatchCalls++
          return { status: 'COMPLETED', receiptId: randomUUID(), outcome: 'unexpected', at: new Date().toISOString() }
        },
      }
      const h = buildHarness({ dispatchAdapter: adapter, confidence: tc.confidence })
      const caller = asCaller(citizenA)
      const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
      const edited = await h.intake.editDraft(caller, conversationId, {
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        draft: { description: `Case ${tc.label}`, categoryId: tc.categoryId, location: tc.location, urgency: 'MEDIUM' },
      })
      const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })
      const outcome = await h.orchestrator.processNext()
      expect(outcome, tc.label).toMatchObject({ status: 'REVIEW', reason: tc.expectedReason })
      expect(dispatchCalls, tc.label).toBe(0)

      const detail = await h.grievances.getGrievanceDetail(asCaller(centralAdmin), sub.grievanceId)
      expect(detail.status, tc.label).toBe('HUMAN_REVIEW')
    }
  })

  it('re-evaluates current policy version at execution time when policy changes after confirmation', async () => {
    const h = buildHarness({ confidence: 0.95 })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Water leak before policy flip', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    // Dynamically mark category sensitive before orchestrator runs.
    h.policies.upsertCategory(makePolicy({ sensitive: true, policyVersion: POLICY_V2 }))
    const outcome = await h.orchestrator.processNext()
    expect(outcome).toMatchObject({ status: 'REVIEW', reason: 'SENSITIVE', policyVersion: POLICY_V2 })
    expect((await h.runs.getRun(sub.runId))?.policyVersion).toBe(POLICY_V2)
  })

  it('recovers an expired lease after worker crash with exactly one work order receipt', async () => {
    let clock = Date.parse('2026-12-29T10:00:00.000Z')
    let dispatchCalls = 0
    const adapter: SimulatedDispatchAdapter = {
      async dispatch() {
        dispatchCalls++
        return {
          status: 'COMPLETED',
          receiptId: deriveStepKey('receipt-seed', String(dispatchCalls)),
          outcome: 'Simulated routing completed',
          at: new Date(clock).toISOString(),
        }
      },
    }
    const h = buildHarness({ dispatchAdapter: adapter, confidence: 0.9, now: () => new Date(clock) })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Crash recovery test', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    // Simulate Worker A claiming and crashing before completion.
    const claimed = await h.runs.claimNextRun({
      leaseOwner: 'crashed-worker',
      leaseDurationMs: 10_000,
      nowIso: new Date(clock).toISOString(),
    })
    expect(claimed?.runId).toBe(sub.runId)
    expect(await h.orchestrator.processNext()).toEqual({ status: 'IDLE' })

    // Advance past lease expiry -> Worker B reclaims and finishes cleanly.
    clock += 11_000
    const recovered = await h.orchestrator.processNext()
    expect(recovered).toMatchObject({ status: 'ASSIGNED', runId: sub.runId })
    expect(dispatchCalls).toBe(1)
    expect((await h.runs.getRun(sub.runId))?.attempts).toBe(2)
  })

  it('provides scoped queue read evidence for M4 via HTTP /api/v1/grievances (owner, dept officer, cross-dept/other denied)', async () => {
    const h = buildHarness({ confidence: 0.92 })
    const cACaller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(cACaller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(cACaller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Scoped queue case', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(cACaller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })
    expect((await h.orchestrator.processNext()).status).toBe('ASSIGNED')

    const profiles = createInMemoryProfileRepository([citizenA, citizenB, officerDept1, officerDept2, centralAdmin])
    const tokenMap = new Map<string, string>([
      ['tok-citizen-a', citizenA.userId],
      ['tok-citizen-b', citizenB.userId],
      ['tok-officer-1', officerDept1.userId],
      ['tok-officer-2', officerDept2.userId],
      ['tok-admin', centralAdmin.userId],
    ])
    const auth = createAuthService({
      supabaseUrl: 'https://isolated.supabase.co',
      webOrigin: 'http://localhost:5173',
      profiles,
      jwtVerifier: {
        issuer: 'https://isolated.supabase.co/auth/v1',
        verify: async (tok: string) => {
          const userId = tokenMap.get(tok)
          if (!userId) return null
          return { userId, issuer: 'https://isolated.supabase.co/auth/v1', expiresAt: new Date(Date.now() + 600_000).toISOString(), expiresAtMs: Date.now() + 600_000, keyId: 'k1' }
        },
      },
    })

    const app = createApp({ auth, domain: { policies: h.policies, grievances: h.grievances, intake: h.intake } })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const addr = server.address()
      if (!addr || typeof addr === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${addr.port}/api/v1`

      const get = (path: string, tok: string) =>
        fetch(`${base}${path}`, { headers: { authorization: `Bearer ${tok}` } })

      const ownerList = await (await get('/grievances', 'tok-citizen-a')).json() as { data: Array<{ grievanceId: string; status: string }> }
      expect(ownerList.data.map(g => [g.grievanceId, g.status])).toEqual([[sub.grievanceId, 'ASSIGNED']])

      const otherCitizenList = await (await get('/grievances', 'tok-citizen-b')).json() as { data: unknown[] }
      expect(otherCitizenList.data).toEqual([])
      expect((await get(`/grievances/${sub.grievanceId}`, 'tok-citizen-b')).status).toBe(403)

      const dept1List = await (await get('/grievances', 'tok-officer-1')).json() as { data: Array<{ grievanceId: string; departmentId: string }> }
      expect(dept1List.data).toHaveLength(1)
      expect(dept1List.data[0]?.departmentId).toBe(DEPT_ROUTINE.departmentId)

      const dept2List = await (await get('/grievances', 'tok-officer-2')).json() as { data: unknown[] }
      expect(dept2List.data).toEqual([])
      expect((await get(`/grievances/${sub.grievanceId}`, 'tok-officer-2')).status).toBe(403)
    } finally {
      server.close()
    }
  })
})
