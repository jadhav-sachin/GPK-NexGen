import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { describe, expect, it } from 'vitest'
import { createApp } from '../../Backend/src/app.js'
import { instrument } from '../../Backend/src/ai/tracing/index.js'
import {
  createAssignmentOrchestrator,
  createInMemoryRunStore,
  deriveStepKey,
} from '../../Backend/src/ai/workflow/index.js'
import { createFallbackIntakeExtractor } from '../../Backend/src/ai/intake/index.js'
import {
  AI_SYSTEM_ACTOR,
  createAuthService,
  createInMemoryProfileRepository,
  toHumanActor,
  type TrustedPrincipal,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import {
  createSimulatedDispatchAdapter,
  type SimulatedDispatchAdapter,
} from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
} from '../../Backend/src/modules/grievances/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../../Backend/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'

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

  it('uses transaction-bound policy read and locks conversation before idempotency check during confirmDraft', async () => {
    const callOrder: string[] = []
    let poolPolicyLookupsDuringConfirm = 0
    let insideConfirm = false

    const basePolicies = createInMemoryPolicyRepository({
      categories: [makePolicy()],
      departments: [DEPT_ROUTINE],
    })
    const trackedPolicies = {
      ...basePolicies,
      async getCategoryById(id: string) {
        if (insideConfirm) poolPolicyLookupsDuringConfirm++
        return basePolicies.getCategoryById(id)
      },
    }
    const baseConv = createInMemoryConversationStore()
    const grievanceStore = createInMemoryGrievanceStore(basePolicies)
    const runs = createInMemoryRunStore()
    const trackedConv: typeof baseConv = {
      ...baseConv,
      async withConfirmTransaction<T>(
        fn: Parameters<NonNullable<typeof baseConv.withConfirmTransaction>>[0],
      ): Promise<T> {
        insideConfirm = true
        try {
          return (await baseConv.withTransaction(async tx => {
            const wrappedTx = {
              ...tx,
              async getConversationForUpdate(id: string) {
                callOrder.push('getConversationForUpdate')
                return tx.getConversationForUpdate(id)
              },
              async getIdempotency(scope: string, callerId: string, key: string) {
                callOrder.push('getIdempotency')
                return tx.getIdempotency(scope, callerId, key)
              },
            }
            return grievanceStore.withTransaction(gtx =>
              runs.withTransaction(rtx => fn(wrappedTx, gtx, rtx)),
            )
          })) as T
        } finally {
          insideConfirm = false
        }
      },
    }
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies: trackedPolicies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
    })
    const intake = createIntakeService({
      store: trackedConv,
      policies: trackedPolicies,
      grievances,
      extractor: createFallbackIntakeExtractor(),
      runs,
      resolveRunCheckpoint: () => ({ confidence: 0.9 }),
    })

    const caller = asCaller(citizenA)
    const { conversationId } = await intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Pool deadlock regression', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })

    callOrder.length = 0
    await intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    expect(poolPolicyLookupsDuringConfirm).toBe(0)
    expect(callOrder.indexOf('getConversationForUpdate')).toBeGreaterThanOrEqual(0)
    expect(callOrder.indexOf('getIdempotency')).toBeGreaterThan(callOrder.indexOf('getConversationForUpdate'))
  })

  it('allows two citizens to confirm separate conversations with the same raw idempotencyKey without run-key collision', async () => {
    const h = buildHarness({ confidence: 0.9 })
    const sharedKey = randomUUID()

    const c1 = asCaller(citizenA)
    const conv1 = await h.intake.startConversation(c1, { language: 'en', idempotencyKey: randomUUID() })
    const ed1 = await h.intake.editDraft(c1, conv1.conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Citizen A issue', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'MEDIUM' },
    })

    const c2 = asCaller(citizenB)
    const conv2 = await h.intake.startConversation(c2, { language: 'en', idempotencyKey: randomUUID() })
    const ed2 = await h.intake.editDraft(c2, conv2.conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Citizen B issue', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'MEDIUM' },
    })

    const sub1 = await h.intake.confirmDraft(c1, conv1.conversationId, { draftVersion: ed1.draftVersion, idempotencyKey: sharedKey })
    const sub2 = await h.intake.confirmDraft(c2, conv2.conversationId, { draftVersion: ed2.draftVersion, idempotencyKey: sharedKey })
    expect(sub1.runId).not.toBe(sub2.runId)

    const r1 = await h.runs.getRun(sub1.runId)
    const r2 = await h.runs.getRun(sub2.runId)
    expect(r1?.idempotencyKey).not.toBe(r2?.idempotencyKey)
  })

  it('backfills POLICY event and tool record idempotently on crash-resume after assessAndGate committed ASSIGNED', async () => {
    let clock = Date.parse('2026-12-29T10:00:00.000Z')
    let dispatchCalls = 0
    const adapter: SimulatedDispatchAdapter = {
      async dispatch() {
        dispatchCalls++
        return {
          status: 'COMPLETED',
          receiptId: deriveStepKey('resume-receipt', String(dispatchCalls)),
          outcome: 'Simulated routing completed',
          at: new Date(clock).toISOString(),
        }
      },
    }
    const h = buildHarness({ dispatchAdapter: adapter, confidence: 0.93, now: () => new Date(clock) })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Crash after assessAndGate', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    // Simulate Worker A claiming, committing assessAndGate -> ASSIGNED, and crashing BEFORE recording POLICY event.
    const claimed = await h.runs.claimNextRun({ leaseOwner: 'crashed-a', leaseDurationMs: 10_000, nowIso: new Date(clock).toISOString() })
    expect(claimed?.runId).toBe(sub.runId)
    await h.grievances.assessAndGate(
      { kind: 'system', actor: AI_SYSTEM_ACTOR, requestId: randomUUID(), runId: sub.runId, model: null, tool: 'assess_and_gate' },
      { grievanceId: sub.grievanceId, expectedVersion: 1, idempotencyKey: deriveStepKey(sub.runId, 'assess_and_gate'), categoryId: 'CAT-T08A-ROUTINE', confidence: 0.93, summary: 'Crash after assessAndGate' },
    )
    expect((await h.runs.listRunEvents(sub.runId)).map(e => e.step)).toEqual(['INTAKE'])

    // Advance past lease expiry -> Worker B recovers cleanly and backfills POLICY + EXECUTION with zero duplicates.
    clock += 11_000
    const outcome = await h.orchestrator.processNext()
    expect(outcome).toMatchObject({ status: 'ASSIGNED', runId: sub.runId })
    expect(dispatchCalls).toBe(1)

    const events = await h.runs.listRunEvents(sub.runId)
    expect(events.map(e => [e.sequence, e.step, e.state])).toEqual([
      [1, 'INTAKE', 'SUCCEEDED'],
      [2, 'POLICY', 'SUCCEEDED'],
      [3, 'EXECUTION', 'SUCCEEDED'],
    ])
    const tools = await h.runs.listToolExecutions(sub.runId)
    expect(tools.map(t => [t.tool, t.outcome])).toEqual([
      ['assess_and_gate', 'SUCCEEDED'],
      ['create_work_order', 'SUCCEEDED'],
    ])

    // Re-appending an already persisted deterministic event is a no-op.
    const replayed = await h.runs.withTransaction(tx =>
      tx.appendRunEvent({
        eventId: deriveStepKey(sub.runId, 'event_policy_assigned'),
        runId: sub.runId,
        step: 'POLICY',
        state: 'SUCCEEDED',
        reason: null,
        at: new Date(clock).toISOString(),
      }),
    )
    expect(replayed.eventId).toBe(events[1]!.eventId)
    expect((await h.runs.listRunEvents(sub.runId))).toHaveLength(3)
  })

  it('reaps expired-lease runs that exhausted maxAttempts to FAILED instead of leaving them stuck RUNNING', async () => {
    let clock = Date.parse('2026-12-29T10:00:00.000Z')
    const h = buildHarness({ confidence: 0.9, now: () => new Date(clock) })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Exhausted lease test', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    // Claim 3 times across expired leases without finishing.
    for (let i = 0; i < 3; i++) {
      const c = await h.runs.claimNextRun({ leaseOwner: `worker-${i}`, leaseDurationMs: 5_000, nowIso: new Date(clock).toISOString() })
      expect(c?.attempts).toBe(i + 1)
      clock += 6_000
    }

    expect(await h.orchestrator.processNext()).toEqual({ status: 'IDLE' })
    const failed = await h.runs.getRun(sub.runId)
    expect(failed?.state).toBe('FAILED')
    expect(failed?.lastErrorCode).toBe('LEASE_EXHAUSTED')
    expect(failed?.leaseOwner).toBeNull()
    expect(failed?.finishedAt).toBeTruthy()
    expect((await h.runs.listRunEvents(sub.runId)).at(-1)).toMatchObject({ step: 'EXECUTION', state: 'FAILED' })
  })

  it('serializes concurrent in-memory RunStore transactions and resumes PENDING work orders across version bumps', async () => {
    const h = buildHarness({ confidence: 0.92 })
    const caller = asCaller(citizenA)
    const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const edited = await h.intake.editDraft(caller, conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Concurrent run tx & WO resume', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

    // 10 concurrent event appends must preserve every row with unique sequential numbering.
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        h.runs.withTransaction(async tx => {
          await new Promise(r => setTimeout(r, idx % 2 === 0 ? 5 : 1))
          await tx.appendRunEvent({
            eventId: deriveStepKey(sub.runId, `concurrent_${idx}`),
            runId: sub.runId,
            step: 'POLICY',
            state: 'RUNNING',
            reason: null,
            at: new Date().toISOString(),
          })
        }),
      ),
    )
    const evs = await h.runs.listRunEvents(sub.runId)
    expect(evs).toHaveLength(11) // 1 INTAKE + 10 concurrent
    expect(evs.map(e => e.sequence)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1))

    // Seed a PENDING work order directly, bump grievance version via startProgress, then resume createWorkOrder.
    const sysCaller = { kind: 'system' as const, actor: AI_SYSTEM_ACTOR, requestId: randomUUID(), runId: sub.runId, model: null, tool: 'create_work_order' }
    await h.grievances.assessAndGate(sysCaller, {
      grievanceId: sub.grievanceId,
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      categoryId: 'CAT-T08A-ROUTINE',
      confidence: 0.92,
      summary: 'Assigned',
    })
    const woKey = deriveStepKey(sub.runId, 'pending_wo_resume')
    await h.grievanceStore.withTransaction(tx =>
      tx.insertWorkOrder({
        workOrderId: randomUUID(),
        grievanceId: sub.grievanceId,
        action: 'ROUTING',
        dispatchChannel: 'internal_mock_water',
        status: 'PENDING',
        receipt: null,
        idempotencyKey: woKey,
        at: new Date().toISOString(),
      }),
    )
    await h.grievances.startProgress(asCaller(officerDept1), sub.grievanceId, {
      expectedVersion: 2,
      idempotencyKey: randomUUID(),
      reason: 'Work started before WO resume',
    })
    const resumed = await h.grievances.createWorkOrder(sysCaller, sub.grievanceId, {
      action: 'ROUTING',
      expectedVersion: 2, // stale compared to current v3, but matches the existing PENDING order
      idempotencyKey: woKey,
    })
    expect(resumed.status).toBe('COMPLETED')
    expect(resumed.receipt?.receiptId).toBeTruthy()

    // Runtime guard rejects non-system caller on getGrievanceForWorkflow.
    await expect(
      h.grievances.getGrievanceForWorkflow(caller as unknown as typeof sysCaller, sub.grievanceId),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('emits redacted assignment.run trace spans without raw complaint text or PII', async () => {
    const exporter = new InMemorySpanExporter()
    const tracing = instrument(new SimpleSpanProcessor({ exporter }))
    try {
      const h = buildHarness({ confidence: 0.91 })
      const orchestrator = createAssignmentOrchestrator({
        runs: h.runs,
        grievances: h.grievances,
        policies: h.policies,
        tracing,
        leaseOwner: 'traced-worker',
      })
      const caller = asCaller(citizenA)
      const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
      const edited = await h.intake.editDraft(caller, conversationId, {
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        draft: {
          description: 'PRIVATE_COMPLAINT_TEXT_DO_NOT_EXPORT 9876543210',
          categoryId: 'CAT-T08A-ROUTINE',
          location: 'Nanded',
          urgency: 'HIGH',
        },
      })
      const sub = await h.intake.confirmDraft(caller, conversationId, {
        draftVersion: edited.draftVersion,
        idempotencyKey: randomUUID(),
      })

      const outcome = await orchestrator.processNext()
      expect(outcome).toMatchObject({ status: 'ASSIGNED', runId: sub.runId })

      const spans = exporter.getFinishedSpans()
      expect(spans).toHaveLength(1)
      expect(spans[0]?.name).toBe('assignment.run')
      expect(spans[0]?.attributes).toMatchObject({
        'langfuse.trace.metadata.runId': sub.runId,
        'langfuse.trace.metadata.grievanceId': sub.grievanceId,
        'nivaran.workflow.outcome': 'ASSIGNED',
        'nivaran.policy.version': POLICY_V1,
      })
      expect(JSON.stringify(spans[0]?.attributes)).not.toContain('PRIVATE_COMPLAINT_TEXT_DO_NOT_EXPORT')
      expect(JSON.stringify(spans[0]?.attributes)).not.toContain('9876543210')
    } finally {
      await tracing.shutdown()
    }
  })

  it('fences stale lease owners so reclaimed runs cannot be overwritten and guards finalized work orders', async () => {
    let clock = Date.parse('2026-12-29T10:00:00.000Z')
    let releaseStalled!: () => void
    let workerAInDispatch!: () => void
    const stalledPromise = new Promise<void>(resolve => { releaseStalled = resolve })
    const inDispatchPromise = new Promise<void>(resolve => { workerAInDispatch = resolve })
    let dispatchCount = 0

    const adapter: SimulatedDispatchAdapter = {
      async dispatch() {
        dispatchCount++
        if (dispatchCount === 1) {
          workerAInDispatch()
          await stalledPromise
        }
        return {
          status: 'COMPLETED',
          receiptId: deriveStepKey('fenced-receipt', String(dispatchCount)),
          outcome: `Receipt #${dispatchCount}`,
          at: new Date(clock).toISOString(),
        }
      },
    }

    const exporter = new InMemorySpanExporter()
    const tracing = instrument(new SimpleSpanProcessor({ exporter }))
    try {
      const h = buildHarness({ dispatchAdapter: adapter, confidence: 0.92, now: () => new Date(clock) })
      const workerA = createAssignmentOrchestrator({
        runs: h.runs,
        grievances: h.grievances,
        policies: h.policies,
        tracing,
        leaseOwner: 'worker-a',
        leaseDurationMs: 5_000,
        now: () => new Date(clock),
      })
      const workerB = createAssignmentOrchestrator({
        runs: h.runs,
        grievances: h.grievances,
        policies: h.policies,
        tracing,
        leaseOwner: 'worker-b',
        leaseDurationMs: 10_000,
        now: () => new Date(clock),
      })

      const caller = asCaller(citizenA)
      const { conversationId } = await h.intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
      const edited = await h.intake.editDraft(caller, conversationId, {
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
        draft: { description: 'Lease fencing test', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
      })
      const sub = await h.intake.confirmDraft(caller, conversationId, { draftVersion: edited.draftVersion, idempotencyKey: randomUUID() })

      // Start Worker A and pause it inside Phase 2 dispatch.
      const pA = workerA.processNext()
      await inDispatchPromise

      // Expire Worker A's lease -> Worker B reclaims and completes.
      clock += 6_000
      const outB = await workerB.processNext()
      expect(outB).toMatchObject({ status: 'ASSIGNED', runId: sub.runId })
      const winnerReceipt = (outB as { receiptId: string }).receiptId

      // Resume stalled Worker A: must NOT overwrite Worker B's work-order receipt or SUCCEEDED run.
      releaseStalled()
      const outA = await pA
      expect(outA).toEqual({ status: 'IDLE' })

      const finalRun = await h.runs.getRun(sub.runId)
      expect(finalRun?.state).toBe('SUCCEEDED')
      expect(finalRun?.checkpoint.receiptId).toBe(winnerReceipt)
      expect(exporter.getFinishedSpans().map(s => s.attributes['nivaran.workflow.outcome']).sort()).toEqual([
        'ASSIGNED',
        'STALE_LEASE',
      ])

      // Direct guard check: updateWorkOrderStatus returns null once COMPLETED.
      const woId = (outB as { workOrderId: string }).workOrderId
      const blockedOverwrite = await h.grievanceStore.withTransaction(tx =>
        tx.updateWorkOrderStatus(woId, 'FAILED', null, new Date(clock).toISOString()),
      )
      expect(blockedOverwrite).toBeNull()
    } finally {
      await tracing.shutdown()
    }
  })

  it('handles policy-flip on resumed ASSIGNED, failed-dispatch crash recovery, and missing grievanceId FAILED outcome', async () => {
    const clock = Date.parse('2026-12-29T10:00:00.000Z')
    const policies = createInMemoryPolicyRepository({
      categories: [makePolicy()],
      departments: [DEPT_ROUTINE],
    })
    const grievanceStore = createInMemoryGrievanceStore(policies)
    const runs = createInMemoryRunStore()
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter,
      now: () => new Date(clock),
    })
    const intake = createIntakeService({
      store: createInMemoryConversationStore(),
      policies,
      grievances,
      extractor: createFallbackIntakeExtractor(),
      runs,
      resolveRunCheckpoint: () => ({ confidence: 0.92 }),
      now: () => new Date(clock),
    })
    const orchestrator = createAssignmentOrchestrator({
      runs,
      grievances,
      policies,
      leaseOwner: 'recovery-worker',
      leaseDurationMs: 5_000,
      now: () => new Date(clock),
    })

    // 1. Policy flips to sensitive=true AFTER assessAndGate committed ASSIGNED -> retry routes grievance to HUMAN_REVIEW.
    const caller = asCaller(citizenA)
    const c1 = await intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const ed1 = await intake.editDraft(caller, c1.conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Policy flip after ASSIGNED', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub1 = await intake.confirmDraft(caller, c1.conversationId, { draftVersion: ed1.draftVersion, idempotencyKey: randomUUID() })
    await grievances.assessAndGate(
      { kind: 'system', actor: AI_SYSTEM_ACTOR, requestId: randomUUID(), runId: sub1.runId, model: null, tool: 'assess_and_gate' },
      { grievanceId: sub1.grievanceId, expectedVersion: 1, idempotencyKey: deriveStepKey(sub1.runId, 'assess_and_gate'), categoryId: 'CAT-T08A-ROUTINE', confidence: 0.92, summary: 'Pre-flip assigned' },
    )
    policies.upsertCategory(makePolicy({ sensitive: true, autoResolutionAllowed: false, policyVersion: POLICY_V2 }))
    const flipped = await orchestrator.processNext()
    expect(flipped).toMatchObject({ status: 'REVIEW', runId: sub1.runId, reason: 'SENSITIVE', policyVersion: POLICY_V2 })
    const g1 = await grievances.getGrievanceDetail(asCaller(centralAdmin), sub1.grievanceId)
    expect(g1.status).toBe('HUMAN_REVIEW')
    expect((await grievances.listReviews(asCaller(centralAdmin), { limit: 10 })).items.some(r => r.grievance.grievanceId === sub1.grievanceId && r.reason === 'SENSITIVE')).toBe(true)

    // 2. Restore routine policy; crash after failed dispatch already moved grievance to HUMAN_REVIEW -> reports FAILED_ACTION.
    policies.upsertCategory(makePolicy({ sensitive: false, autoResolutionAllowed: true, policyVersion: POLICY_V1 }))
    const c2 = await intake.startConversation(caller, { language: 'en', idempotencyKey: randomUUID() })
    const ed2 = await intake.editDraft(caller, c2.conversationId, {
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      draft: { description: 'Crash after failed dispatch', categoryId: 'CAT-T08A-ROUTINE', location: 'Nanded', urgency: 'HIGH' },
    })
    const sub2 = await intake.confirmDraft(caller, c2.conversationId, { draftVersion: ed2.draftVersion, idempotencyKey: randomUUID() })
    const sys = { kind: 'system' as const, actor: AI_SYSTEM_ACTOR, requestId: randomUUID(), runId: sub2.runId, model: null, tool: 'create_work_order' }
    await grievances.assessAndGate(sys, {
      grievanceId: sub2.grievanceId,
      expectedVersion: 1,
      idempotencyKey: deriveStepKey(sub2.runId, 'assess_and_gate'),
      categoryId: 'CAT-T08A-ROUTINE',
      confidence: 0.92,
      summary: 'Assigned before failed WO',
    })
    await grievanceStore.withTransaction(tx =>
      tx.insertWorkOrder({
        workOrderId: randomUUID(),
        grievanceId: sub2.grievanceId,
        action: 'ROUTING',
        dispatchChannel: 'internal_mock_water',
        status: 'FAILED',
        receipt: null,
        idempotencyKey: deriveStepKey(sub2.runId, 'routing_work_order'),
        at: new Date(clock).toISOString(),
      }),
    )
    await grievances.routeFailedActionToReview(sys, sub2.grievanceId, {
      expectedVersion: 2,
      idempotencyKey: deriveStepKey(sub2.runId, 'failed_dispatch_review'),
      summary: 'Failed routing dispatch',
    })
    const rec2 = await orchestrator.processNext()
    expect(rec2).toMatchObject({ status: 'REVIEW', runId: sub2.runId, reason: 'FAILED_ACTION' })
    expect((await runs.listRunEvents(sub2.runId)).at(-1)).toMatchObject({ step: 'EXECUTION', state: 'FAILED', reason: 'FAILED_ACTION' })

    // 3. Missing grievanceId returns FAILED (not RETRY).
    const orphanRunId = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: orphanRunId,
        grievanceId: null,
        conversationId: c2.conversationId,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: randomUUID(),
        requestId: randomUUID(),
        policyVersion: null,
        idempotencyKey: randomUUID(),
        at: new Date(clock).toISOString(),
      }),
    )
    const orphan = await orchestrator.processNext()
    expect(orphan).toEqual({ status: 'FAILED', runId: orphanRunId, grievanceId: '', errorCode: 'MISSING_GRIEVANCE' })
    expect((await runs.getRun(orphanRunId))?.state).toBe('FAILED')
  })
})
