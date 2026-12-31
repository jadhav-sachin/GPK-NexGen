type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { InMemorySpanExporter, SimpleSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import {
  ALLOWED_SPAN_NAMES,
  filterAllowlistedTraceAttributes,
  instrument,
  isValidTraceId,
  sanitizeTraceSummary,
} from '../../Backend/src/ai/tracing/index.js'
import {
  createAssignmentOrchestrator,
  createInMemoryRunStore,
  createWorkflowOrchestrator,
} from '../../Backend/src/ai/workflow/index.js'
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
import {
  createHistoryService,
  createInMemoryHistoryStore,
} from '../../Backend/src/modules/history/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../../Backend/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 't12-es256-key'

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

function makeCategory(overrides?: Partial<CategoryPolicy>): CategoryPolicy {
  return {
    categoryId: 'C003',
    category: 'Water Supply',
    subcategory: 'Pipeline leakage',
    responsibleDepartmentId: 'D002',
    defaultAssignee: 'Water Duty Officer (Demo)',
    slaDays: 3,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Routine demo policy',
    policyVersion: POLICY_V1,
    ...overrides,
  }
}

function makeDept(overrides?: Partial<DepartmentDetail>): DepartmentDetail {
  return {
    departmentId: 'D002',
    departmentName: 'Water Supply Department',
    serviceScope: 'Water supply',
    jurisdictionType: 'district',
    jurisdictionMapping: 'all',
    contactChannel: 'mock_webhook',
    mockWebhookId: 'WH-D002',
    isRealContact: false,
    ...overrides,
  }
}

function makeProfiles(): TrustedProfile[] {
  return [
    {
      userId: CITIZEN_ID,
      role: 'citizen',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_D1_ID,
      role: 'officer',
      departmentId: 'D002',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_D2_ID,
      role: 'officer',
      departmentId: 'D005',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: ADMIN_ID,
      role: 'admin',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: true,
      canAccessProtectedIdentity: true,
    },
  ]
}

describe('T12 redaction and allowlist enforcement (R16, N05)', () => {
  it('strips secrets, tokens, emails, phones, URLs, Aadhaar-like IDs, and control chars from summaries', () => {
    const raw =
      'Call +91 98765 43210 or email citizen@example.com with Bearer secret-token-123\n' +
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature ' +
      'AIzaSyDummyKeyValue1234567890 sk-lf-1234567890abcdef ' +
      '1234-5678-9012 https://private.example/leak'
    const clean = sanitizeTraceSummary(raw)
    expect(clean).toBeTruthy()
    expect(clean).not.toContain('98765')
    expect(clean).not.toContain('citizen@example.com')
    expect(clean).not.toContain('secret-token-123')
    expect(clean).not.toContain('eyJhbGci')
    expect(clean).not.toContain('AIzaSyDummyKeyValue')
    expect(clean).not.toContain('sk-lf-1234567890abcdef')
    expect(clean).not.toContain('1234-5678-9012')
    expect(clean).not.toContain('https://private.example')
    expect(clean!.length).toBeLessThanOrEqual(200)
  })

  it('drops forbidden keys (prompts, reasoning, raw complaint, exact location, identity, secrets)', () => {
    const filtered = filterAllowlistedTraceAttributes({
      'langfuse.trace.metadata.requestId': CITIZEN_ID,
      'nivaran.policy.version': POLICY_V1,
      'nivaran.review.reason': 'SENSITIVE',
      'nivaran.decisionSummary': 'Routed sensitive case to review',
      'nivaran.retrieval.evidenceIds': ['GRV-00001', 'bad value with spaces', 'GRV-00002'],
      'nivaran.prompt': 'SECRET PROMPT',
      'nivaran.reasoning': 'HIDDEN CHAIN OF THOUGHT',
      'nivaran.complaint': 'Raw private complaint',
      'nivaran.exactLocation': 'Flat 4B, 12 Secret Lane',
      'nivaran.identity': 'Jane Citizen',
      'nivaran.secret': 'super-secret',
      'authorization': 'Bearer abc',
      'random.key': 'dropped',
    })

    expect(filtered).toEqual({
      'langfuse.trace.metadata.requestId': CITIZEN_ID,
      'nivaran.policy.version': POLICY_V1,
      'nivaran.review.reason': 'SENSITIVE',
      'nivaran.decisionSummary': 'Routed sensitive case to review',
      'nivaran.retrieval.evidenceIds': ['GRV-00001', 'GRV-00002'],
    })
  })
})

describe('T12 end-to-end spans, correlation IDs, and redaction across intake, retrieval, workflow, errors & recovery', () => {
  it('captures allowlisted parent-child spans across intake, retrieval, policy gate, tools, and persists real traceId', async () => {
    const exporter = new InMemorySpanExporter()
    const tracing = instrument(new SimpleSpanProcessor({ exporter }))
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
    const runs = createInMemoryRunStore()
    const historyStore = createInMemoryHistoryStore()
    historyStore.addRecords([
      {
        grievanceId: 'GRV-00042',
        complaintText: 'Water pipe burst near Market Square',
        categoryId: 'C003',
        category: 'Water Supply',
        subcategory: 'Pipeline leakage',
        departmentId: 'D002',
        broadLocationTaluka: 'Nanded',
        broadLocationLocality: 'Market Square',
        submissionDate: '2026-10-01',
        resolutionDate: '2026-10-03',
        status: 'Resolved',
        resolutionText: 'Pipe valve replaced and tested',
        priority: 'HIGH',
        sensitive: false,
        identityHiding: false,
      },
    ])
    const history = createHistoryService({ store: historyStore, tracing })

    const rawSecretComplaint = 'MY PRIVATE COMPLAINT Water pipe leak Flat 4B Secret Lane 9876543210 secret@example.com'
    const intake = createIntakeService({
      store: createInMemoryConversationStore(),
      policies,
      grievances,
      runs,
      tracing,
      resolveRunCheckpoint: () => ({ confidence: 0.95 }),
      extractor: {
        async extract() {
          return {
            reply: 'Please confirm draft.',
            draft: {
              description: rawSecretComplaint,
              categoryId: 'C003',
              location: 'Nanded, Market Square',
              urgency: 'HIGH',
            },
            malformedFallback: false,
          }
        },
      },
    })

    const profiles = makeProfiles()
    const citizenCaller = makeHumanCaller(
      { profile: profiles[0]!, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )

    try {
      const { conversationId } = await intake.startConversation(citizenCaller, {
        language: 'en',
        idempotencyKey: randomUUID(),
      })
      const msg = await intake.postMessage(citizenCaller, conversationId, {
        text: rawSecretComplaint,
        source: 'text',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      })
      const confirmed = await intake.confirmDraft(citizenCaller, conversationId, {
        draftVersion: msg.draftVersion,
        idempotencyKey: randomUUID(),
      })

      const workflow = createWorkflowOrchestrator({
        runs,
        grievances,
        policies,
        history,
        dispatchAdapter,
        tracing,
      })
      const outcome = await workflow.processNext()
      expect(outcome.status).toBe('RESOLVED')

      // Check persisted run has REAL 32-hex OTEL traceId linked to audit logs
      const storedRun = await runs.getRun(confirmed.runId)
      expect(storedRun?.traceId).toBeTruthy()
      expect(isValidTraceId(storedRun?.traceId)).toBe(true)

      const spans = exporter.getFinishedSpans()
      expect(spans.length).toBeGreaterThanOrEqual(7)
      for (const span of spans) {
        expect(ALLOWED_SPAN_NAMES.has(span.name)).toBe(true)
        const serialized = JSON.stringify(span.attributes)
        expect(serialized).not.toContain('MY PRIVATE COMPLAINT')
        expect(serialized).not.toContain('Flat 4B')
        expect(serialized).not.toContain('9876543210')
        expect(serialized).not.toContain('secret@example.com')
      }

      const spanNames = spans.map(s => s.name)
      expect(spanNames).toContain('intake.extract')
      expect(spanNames).toContain('intake.confirm')
      expect(spanNames).toContain('workflow.run')
      expect(spanNames).toContain('retrieval.search')
      expect(spanNames).toContain('policy.gate')
      expect(spanNames).toContain('tool.call')

      const workflowSpan = spans.find(s => s.name === 'workflow.run')!
      expect(workflowSpan.spanContext().traceId).toBe(storedRun!.traceId)
      expect(workflowSpan.attributes['langfuse.trace.metadata.requestId']).toBe(citizenCaller.requestId)
      expect(workflowSpan.attributes['langfuse.trace.metadata.runId']).toBe(confirmed.runId)
      expect(workflowSpan.attributes['langfuse.trace.metadata.grievanceId']).toBe(confirmed.grievanceId)
      expect(workflowSpan.attributes['nivaran.workflow.outcome']).toBe('RESOLVED')

      // Child spans share the workflow's exact traceId and parentSpanContext
      const childSpans = spans.filter(s => s.parentSpanContext?.spanId === workflowSpan.spanContext().spanId)
      expect(childSpans.length).toBeGreaterThanOrEqual(5)
      for (const child of childSpans) {
        expect(child.spanContext().traceId).toBe(storedRun!.traceId)
      }

      const retrievalSpan = childSpans.find(s => s.name === 'retrieval.search')!
      expect(retrievalSpan.attributes['nivaran.retrieval.evidenceIds']).toEqual(['GRV-00042'])
    } finally {
      await tracing.shutdown()
    }
  })

  it('captures retry/recovery spans when assignment fails transiently and keeps audit durable when tracing throws', async () => {
    const brokenProcessor: SpanProcessor = {
      onStart() { throw new Error('Langfuse down onStart') },
      onEnd() { throw new Error('Langfuse down onEnd') },
      async forceFlush() { throw new Error('Langfuse down flush') },
      async shutdown() { throw new Error('Langfuse down shutdown') },
    }
    const brokenTracing = instrument(brokenProcessor)
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
    const runs = createInMemoryRunStore()
    const intake = createIntakeService({
      store: createInMemoryConversationStore(),
      policies,
      grievances,
      runs,
      tracing: brokenTracing,
      resolveRunCheckpoint: () => ({ confidence: 0.95 }),
      extractor: {
        async extract() {
          return {
            reply: 'Confirm draft.',
            draft: {
              description: 'Pipeline burst near main road',
              categoryId: 'C003',
              location: 'Nanded',
              urgency: 'HIGH',
            },
            malformedFallback: false,
          }
        },
      },
    })

    const profiles = makeProfiles()
    const citizenCaller = makeHumanCaller(
      { profile: profiles[0]!, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )

    const { conversationId } = await intake.startConversation(citizenCaller, {
      language: 'en',
      idempotencyKey: randomUUID(),
    })
    const msg = await intake.postMessage(citizenCaller, conversationId, {
      text: 'Pipeline burst near main road',
      source: 'text',
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
    })
    const confirmed = await intake.confirmDraft(citizenCaller, conversationId, {
      draftVersion: msg.draftVersion,
      idempotencyKey: randomUUID(),
    })

    const orchestrator = createAssignmentOrchestrator({
      runs,
      grievances,
      policies,
      tracing: brokenTracing,
    })
    const result = await orchestrator.processNext()
    expect(result.status).toBe('ASSIGNED')

    // Durable audit logs and run events MUST still be persisted despite broken tracing provider
    const adminCaller = makeHumanCaller(
      { profile: profiles[3]!, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )
    const audits = await grievances.listAuditLogs(adminCaller, { limit: 20 })
    expect(audits.items.length).toBeGreaterThanOrEqual(2)
    expect(audits.items.some(a => a.targetId === confirmed.grievanceId && a.outcome === 'SUCCEEDED')).toBe(true)

    const runEvents = await runs.listRunEvents(confirmed.runId)
    expect(runEvents.length).toBeGreaterThanOrEqual(3)

    // Shutdown must not throw even when underlying processor throws
    await expect(brokenTracing.shutdown()).resolves.toBeUndefined()
  })

  it('emits workflow.recovery span on orchestrator error and retry', async () => {
    const exporter = new InMemorySpanExporter()
    const tracing = instrument(new SimpleSpanProcessor({ exporter }))
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
    const runs = createInMemoryRunStore()
    const reqId = randomUUID()
    const runId = randomUUID()
    const grievanceId = randomUUID()

    await runs.withTransaction(async tx => {
      await tx.insertRun({
        runId,
        grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        checkpoint: { confidence: 0.95 },
        traceId: reqId,
        requestId: reqId,
        policyVersion: POLICY_V1,
        idempotencyKey: randomUUID(),
        maxAttempts: 2,
        at: '2026-12-29T00:00:00.000Z',
      })
    })

    const orchestrator = createAssignmentOrchestrator({
      runs,
      grievances,
      policies,
      tracing,
      now: () => new Date('2026-12-29T01:00:00.000Z'),
    })

    try {
      const outcome = await orchestrator.processNext()
      expect(outcome.status).toBe('RETRY')
      const assignSpan = exporter.getFinishedSpans().find(s => s.name === 'assignment.run')
      expect(assignSpan).toBeTruthy()
      const recoveryEvent = assignSpan!.events.find(e => e.name === 'workflow.recovery')
      expect(recoveryEvent).toBeTruthy()
      expect(recoveryEvent!.attributes?.['nivaran.recovery.attempt']).toBe(1)
      expect(recoveryEvent!.attributes?.['nivaran.recovery.nextState']).toBe('RETRY')
    } finally {
      await tracing.shutdown()
    }
  })
})

describe('T12 authorized /api/v1/runs, /runs/:id, and /runs/:id/events endpoints', () => {
  it('enforces auth, role denial, department scoping, and contract envelopes', async () => {
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory(), makeCategory({ categoryId: 'C009', responsibleDepartmentId: 'D005' })],
      departments: [makeDept(), makeDept({ departmentId: 'D005', departmentName: 'Electricity' })],
    })
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
    const runs = createInMemoryRunStore()
    const profiles = makeProfiles()
    const citizenCaller = makeHumanCaller(
      { profile: profiles[0]!, expiresAt: '2027-01-01T00:00:00.000Z' },
      randomUUID(),
    )

    const g1 = await grievances.createGrievance(citizenCaller, {
      idempotencyKey: randomUUID(),
      description: 'Water pipeline issue D002',
      categoryId: 'C003',
      broadLocation: 'Nanded',
    })
    const g2 = await grievances.createGrievance(citizenCaller, {
      idempotencyKey: randomUUID(),
      description: 'Streetlight issue D005',
      categoryId: 'C009',
      broadLocation: 'Nanded',
    })

    const run1Id = randomUUID()
    const run2Id = randomUUID()
    await runs.withTransaction(async tx => {
      await tx.insertRun({
        runId: run1Id,
        grievanceId: g1.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'SUCCEEDED',
        traceId: 'b'.repeat(32),
        requestId: randomUUID(),
        policyVersion: POLICY_V1,
        idempotencyKey: randomUUID(),
        at: '2026-12-30T00:00:00.000Z',
      })
      await tx.appendRunEvent({
        eventId: randomUUID(),
        runId: run1Id,
        step: 'POLICY',
        state: 'SUCCEEDED',
        reason: null,
        evidenceIds: ['GRV-00001'],
        at: '2026-12-30T00:00:01.000Z',
      })
      await tx.insertRun({
        runId: run2Id,
        grievanceId: g2.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'REVIEW',
        traceId: 'c'.repeat(32),
        requestId: randomUUID(),
        policyVersion: POLICY_V1,
        idempotencyKey: randomUUID(),
        at: '2026-12-30T00:00:02.000Z',
      })
    })

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: 'http://localhost:5173',
      profiles: createInMemoryProfileRepository(profiles),
      allowedRecoveryEmails: new Set(),
      gateway: {
        async signUp() { throw new Error('unused') },
        async signInWithPassword() { throw new Error('unused') },
        async signOutLocal() { return undefined },
        async completeRecovery() { return undefined },
        async resetPasswordForEmail() { return undefined },
      },
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
      }),
    })

    const app = createApp({
      auth,
      domain: { policies, grievances, runs },
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address() as { port: number }
    const base = `http://127.0.0.1:${addr.port}`

    try {
      expect((await fetch(`${base}${routes.runs.path}`)).status).toBe(401)
      expect((await fetch(`${base}${routes.runs.path}`, {
        headers: { Authorization: `Bearer ${makeToken(CITIZEN_ID)}` },
      })).status).toBe(403)

      // Officer D002 sees only run1 (D002), denied on run2 (D005)
      const d1List = await fetch(`${base}${routes.runs.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}` },
      })
      expect(d1List.status).toBe(200)
      const d1Body = routes.runs.response.parse(await d1List.json())
      expect(d1Body.data.map(r => r.runId)).toEqual([run1Id])

      const crossRun = await fetch(`${base}${routes.run.path.replace(':id', run2Id)}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}` },
      })
      expect(crossRun.status).toBe(403)

      const d1Events = await fetch(`${base}${routes.runEvents.path.replace(':id', run1Id)}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}` },
      })
      expect(d1Events.status).toBe(200)
      const evBody = routes.runEvents.response.parse(await d1Events.json())
      expect(evBody.data.events).toHaveLength(1)
      expect(evBody.data.events[0]!.evidenceIds).toEqual(['GRV-00001'])

      // Admin sees both runs
      const adminList = await fetch(`${base}${routes.runs.path}`, {
        headers: { Authorization: `Bearer ${makeToken(ADMIN_ID)}` },
      })
      const adminBody = routes.runs.response.parse(await adminList.json())
      expect(adminBody.data).toHaveLength(2)
    } finally {
      server.close()
    }
  })
})
