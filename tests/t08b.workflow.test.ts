import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createInMemoryRunStore,
  createValidatedToolRegistry,
  createWorkflowOrchestrator,
} from '../apps/api/src/ai/workflow/index.js'
import type { SimulatedDispatchAdapter } from '../apps/api/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  type HumanCaller,
} from '../apps/api/src/modules/grievances/index.js'
import {
  createHistoryService,
  createInMemoryHistoryStore,
} from '../apps/api/src/modules/history/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../apps/api/src/modules/intake/index.js'
import {
  DomainError,
  type CategoryPolicy,
  type DepartmentDetail,
  type PolicyRepository,
} from '../apps/api/src/modules/policy/index.js'
import type { ActiveRunSpan, TraceBoundary } from '../apps/api/src/ai/tracing/index.js'

const CITIZEN_CALLER: HumanCaller = {
  kind: 'human',
  actor: {
    kind: 'human',
    actorId: 'citizen-t08b-1',
    role: 'citizen',
    isHuman: true,
  },
  principal: {
    profile: {
      userId: 'citizen-t08b-1',
      role: 'citizen',
      departmentId: null,
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
      active: true,
      preferredLanguage: 'en',
    },
    expiresAt: '2026-12-31T00:00:00.000Z',
  },
  requestId: 'req-t08b-1',
}

function createTestPolicies(): PolicyRepository {
  const categories = new Map<string, CategoryPolicy>([
    [
      'CAT-WATER',
      {
        categoryId: 'CAT-WATER',
        category: 'Water Supply',
        subcategory: 'Pipe Leak',
        responsibleDepartmentId: 'DEPT-WATER',
        defaultAssignee: 'officer-water-1',
        slaDays: 2,
        defaultPriority: 'HIGH',
        sensitive: false,
        identityHiding: false,
        autoResolutionAllowed: true,
        policyNote: 'Routine water supply maintenance',
        policyVersion: 'policy-v1',
      },
    ],
    [
      'CAT-SENSITIVE',
      {
        categoryId: 'CAT-SENSITIVE',
        category: 'Harassment',
        subcategory: 'Workplace',
        responsibleDepartmentId: 'DEPT-LEGAL',
        defaultAssignee: 'officer-legal-1',
        slaDays: 1,
        defaultPriority: 'CRITICAL',
        sensitive: true,
        identityHiding: false,
        autoResolutionAllowed: false,
        policyNote: 'Requires human review',
        policyVersion: 'policy-v1',
      },
    ],
  ])

  const departments = new Map<string, DepartmentDetail>([
    [
      'DEPT-WATER',
      {
        departmentId: 'DEPT-WATER',
        departmentName: 'Water Works',
        serviceScope: 'Water supply and pipelines',
        jurisdictionType: 'CITYWIDE',
        jurisdictionMapping: 'ALL',
        contactChannel: 'mock:water',
        mockWebhookId: 'mock-water-hook',
        isRealContact: false,
      },
    ],
    [
      'DEPT-LEGAL',
      {
        departmentId: 'DEPT-LEGAL',
        departmentName: 'Legal & Vigilance',
        serviceScope: 'Sensitive and vigilance cases',
        jurisdictionType: 'CITYWIDE',
        jurisdictionMapping: 'ALL',
        contactChannel: 'mock:legal',
        mockWebhookId: 'mock-legal-hook',
        isRealContact: false,
      },
    ],
  ])

  return {
    async getCategoryById(categoryId: string) {
      return categories.get(categoryId) ?? null
    },
    async listCategories() {
      return { items: [...categories.values()], nextCursor: null }
    },
    async getDepartmentById(departmentId: string) {
      return departments.get(departmentId) ?? null
    },
    async listDepartments() {
      return {
        items: [...departments.values()].map(({ departmentId, departmentName }) => ({
          departmentId,
          departmentName,
        })),
        nextCursor: null,
      }
    },
  }
}

async function createTestHistory() {
  const store = createInMemoryHistoryStore()
  store.addRecords([
    {
      grievanceId: 'HIST-001',
      complaintText: 'Broken water main near Ward 12 market repaired by valve replacement.',
      categoryId: 'CAT-WATER',
      category: 'Water Supply',
      subcategory: 'Pipe Leak',
      departmentId: 'DEPT-WATER',
      broadLocationTaluka: 'Central',
      broadLocationLocality: 'Ward 12',
      submissionDate: '2026-10-01T00:00:00.000Z',
      resolutionDate: '2026-10-01T10:00:00.000Z',
      status: 'CLOSED',
      resolutionText: 'Valve replaced and pressure restored within 12 hours.',
      priority: 'HIGH',
      sensitive: false,
      identityHiding: false,
    },
  ])
  return createHistoryService({ store })
}

describe('T08b workflow orchestrator & validated tool registry', () => {
  it('runs T07 retrieval, mock dispatch, and safe RESOLVED (never auto-close) with separate closure confirmation', async () => {
    const policies = createTestPolicies()
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'COMPLETED',
          receiptId: '00000000-0000-4000-8000-000000000001',
          outcome: 'Simulated resolution recorded',
          at: '2026-12-29T18:00:00.000Z',
        }
      },
    }
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter,
    })
    const runs = createInMemoryRunStore()
    const history = await createTestHistory()

    const created = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Broken water main near Ward 12 market',
      categoryId: 'CAT-WATER',
      broadLocation: 'Ward 12',
      idempotencyKey: 'create-t08b-1',
    })

    const runId = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId,
        grievanceId: created.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runId,
        requestId: 'req-t08b-1',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t08b-1',
        checkpoint: { confidence: 0.95 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )

    const orchestrator = createWorkflowOrchestrator({
      runs,
      grievances,
      policies,
      history,
      dispatchAdapter,
    })

    const outcome = await orchestrator.processNext()
    expect(outcome.status).toBe('RESOLVED')
    if (outcome.status === 'RESOLVED') {
      expect(outcome.receiptId).toBe('00000000-0000-4000-8000-000000000001')
      expect(outcome.resolutionVersion).toBe(1)
      expect(outcome.evidenceIds).toContain('HIST-001')
    }

    const detail = await grievances.getGrievanceDetail(CITIZEN_CALLER, created.grievanceId)
    expect(detail.status).toBe('RESOLVED')
    expect(detail.status).not.toBe('CLOSED')

    const notifications = await grievances.listNotifications(CITIZEN_CALLER, {
      limit: 20,
    })
    expect(notifications.items.some(n => n.key === 'grievance.resolved')).toBe(true)

    // Separate closure only via versioned resolution confirmation
    const confirmed = await grievances.submitFeedback(CITIZEN_CALLER, created.grievanceId, {
      resolutionVersion: 1,
      decision: 'CONFIRM',
      comment: 'Water pressure is restored.',
      idempotencyKey: 'confirm-t08b-1',
    })
    expect(confirmed.status).toBe('CLOSED')
  })

  it('routes failed mock dispatch to HUMAN_REVIEW and never resolves', async () => {
    const policies = createTestPolicies()
    const grievanceStore = createInMemoryGrievanceStore()
    const failingDispatch: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'FAILED',
          reason: 'MOCK_ADAPTER_TIMEOUT',
        }
      },
    }
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter: failingDispatch,
    })
    const runs = createInMemoryRunStore()
    const history = await createTestHistory()

    const created = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Water pipe leak on main road',
      categoryId: 'CAT-WATER',
      broadLocation: 'Ward 12',
      idempotencyKey: 'create-t08b-2',
    })

    const runId = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId,
        grievanceId: created.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runId,
        requestId: 'req-t08b-2',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t08b-2',
        checkpoint: { confidence: 0.95 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )

    const orchestrator = createWorkflowOrchestrator({
      runs,
      grievances,
      policies,
      history,
      dispatchAdapter: failingDispatch,
    })

    const outcome = await orchestrator.processNext()
    expect(outcome.status).toBe('REVIEW')
    if (outcome.status === 'REVIEW') {
      expect(outcome.reason).toBe('FAILED_ACTION')
    }

    const detail = await grievances.getGrievanceDetail(CITIZEN_CALLER, created.grievanceId)
    expect(detail.status).toBe('HUMAN_REVIEW')
  })

  it('routes sensitive cases to HUMAN_REVIEW without auto-resolution', async () => {
    const policies = createTestPolicies()
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'COMPLETED',
          receiptId: 'should-not-happen',
          outcome: 'should-not-happen',
          at: '2026-12-29T18:00:00.000Z',
        }
      },
    }
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter,
    })
    const runs = createInMemoryRunStore()
    const history = await createTestHistory()

    const created = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Sensitive harassment complaint',
      categoryId: 'CAT-SENSITIVE',
      idempotencyKey: 'create-t08b-3',
    })

    const runId = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId,
        grievanceId: created.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runId,
        requestId: 'req-t08b-3',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t08b-3',
        at: '2026-12-29T18:00:00.000Z',
      }),
    )

    const orchestrator = createWorkflowOrchestrator({
      runs,
      grievances,
      policies,
      history,
      dispatchAdapter,
    })

    const outcome = await orchestrator.processNext()
    expect(outcome.status).toBe('REVIEW')
    if (outcome.status === 'REVIEW') {
      expect(outcome.reason).toBe('SENSITIVE')
    }
  })

  it('rejects invalid tool arguments in ValidatedToolRegistry', async () => {
    const policies = createTestPolicies()
    const grievanceStore = createInMemoryGrievanceStore()
    const dispatchAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'COMPLETED',
          receiptId: 'r-1',
          outcome: 'ok',
          at: '2026-12-29T18:00:00.000Z',
        }
      },
    }
    const grievances = createGrievanceService({
      store: grievanceStore,
      policies,
      dispatchAdapter,
    })
    const history = await createTestHistory()

    const registry = createValidatedToolRegistry({
      history,
      policies,
      grievances,
      dispatchAdapter,
    })

    const invalidSearch = await registry.searchHistoricalEvidence({ query: '', limit: 99 })
    expect(invalidSearch.outcome).toBe('DENIED')
  })

  it('T13 regressions: routes out-of-jurisdiction and REOPENED to review, sanitizes error codes, and reaps exhausted leases', async () => {
    const policies = createTestPolicies()
    const scopedPolicies: PolicyRepository = {
      ...policies,
      async getDepartmentById(departmentId: string) {
        if (departmentId === 'DEPT-WATER') {
          return {
            departmentId: 'DEPT-WATER',
            departmentName: 'Water Works',
            serviceScope: 'Water supply',
            jurisdictionType: 'TALUKA',
            jurisdictionMapping: 'Nanded',
            contactChannel: 'mock:water',
            mockWebhookId: 'mock-water-hook',
            isRealContact: false,
          }
        }
        return policies.getDepartmentById(departmentId)
      },
    }
    const dispatchAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'COMPLETED',
          receiptId: '00000000-0000-4000-8000-000000000099',
          outcome: 'Simulated resolution',
          at: '2026-12-29T18:00:00.000Z',
        }
      },
    }
    const grievanceStore = createInMemoryGrievanceStore()
    const grievances = createGrievanceService({ store: grievanceStore, policies: scopedPolicies, dispatchAdapter })
    const runs = createInMemoryRunStore()
    const history = await createTestHistory()

    // 1. Out-of-jurisdiction broadLocation -> HUMAN_REVIEW (UNKNOWN_JURISDICTION)
    const outsideCase = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Pipe leak outside service area',
      categoryId: 'CAT-WATER',
      broadLocation: 'Kinwat',
      idempotencyKey: 'create-t13-jurisdiction',
    })
    const runOutside = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runOutside,
        grievanceId: outsideCase.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runOutside,
        requestId: 'req-t13-1',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-jurisdiction',
        checkpoint: { confidence: 0.95 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const orchestrator = createWorkflowOrchestrator({
      runs,
      grievances,
      policies: scopedPolicies,
      history,
      dispatchAdapter,
      now: () => new Date('2026-12-29T18:05:00.000Z'),
    })
    const outsideOutcome = await orchestrator.processNext()
    expect(outsideOutcome.status).toBe('REVIEW')
    if (outsideOutcome.status === 'REVIEW') {
      expect(outsideOutcome.reason).toBe('UNKNOWN_JURISDICTION')
    }

    // 2. REOPENED grievance -> HUMAN_REVIEW (DISPUTE), never auto-resolved
    const disputed = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Pipe leak reopened after dispute',
      categoryId: 'CAT-WATER',
      broadLocation: 'Nanded',
      idempotencyKey: 'create-t13-reopen',
    })
    const staffCaller: HumanCaller = {
      kind: 'human',
      actor: { kind: 'human', actorId: 'officer-t13', role: 'officer', isHuman: true },
      principal: {
        profile: {
          userId: 'officer-t13',
          role: 'officer',
          departmentId: 'DEPT-WATER',
          canReviewUnassigned: false,
          canAccessProtectedIdentity: false,
          active: true,
          preferredLanguage: 'en',
        },
        expiresAt: '2027-01-01T00:00:00.000Z',
      },
      requestId: 'req-t13-staff',
    }
    const assigned = await grievances.assignGrievance(staffCaller, disputed.grievanceId, {
      departmentId: 'DEPT-WATER',
      reason: 'Initial assign',
      expectedVersion: disputed.version,
      idempotencyKey: 'assign-t13-reopen',
    })
    const inProg = await grievances.startProgress(staffCaller, disputed.grievanceId, {
      expectedVersion: assigned.version,
      idempotencyKey: 'prog-t13-reopen',
    })
    const resolved = await grievances.resolveGrievance(staffCaller, disputed.grievanceId, {
      evidence: 'Receipt',
      resolution: 'Fixed once',
      expectedVersion: inProg.version,
      idempotencyKey: 'res-t13-reopen',
    })
    const reopened = await grievances.submitFeedback(CITIZEN_CALLER, disputed.grievanceId, {
      resolutionVersion: resolved.resolutionVersion ?? 1,
      decision: 'DISPUTE',
      comment: 'Still leaking',
      idempotencyKey: 'disp-t13-reopen',
    })
    expect(reopened.status).toBe('REOPENED')

    const runReopen = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runReopen,
        grievanceId: disputed.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runReopen,
        requestId: 'req-t13-2',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-reopen',
        checkpoint: { confidence: 0.99 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const reopenOutcome = await orchestrator.processNext()
    expect(reopenOutcome.status).toBe('REVIEW')
    if (reopenOutcome.status === 'REVIEW') {
      expect(reopenOutcome.reason).toBe('DISPUTE')
    }
    const adminCaller: HumanCaller = {
      kind: 'human',
      actor: { kind: 'human', actorId: 'admin-t13', role: 'admin', isHuman: true },
      principal: {
        profile: {
          userId: 'admin-t13',
          role: 'admin',
          departmentId: null,
          canReviewUnassigned: true,
          canAccessProtectedIdentity: true,
          active: true,
          preferredLanguage: 'en',
        },
        expiresAt: '2027-01-01T00:00:00.000Z',
      },
      requestId: 'req-t13-admin',
    }
    const auditLogs = await grievances.listAuditLogs(adminCaller, { limit: 50 })
    const disputeAudit = auditLogs.items.find(
      item => item.targetId === disputed.grievanceId && item.reason === 'DISPUTE' && item.actor === 'AI_SYSTEM',
    )
    expect(disputeAudit?.action).toBe('grievance.dispute_review')

    // 2b. Null location and missing department both fail closed to HUMAN_REVIEW (UNKNOWN_JURISDICTION)
    //     without crashing or retrying, and trace policy gate records HUMAN_REVIEW (never ASSIGNED).
    const recordedGates: Array<{ targetStatus: string; reason?: string | null | undefined }> = []
    const recordedRecoveries: Array<{ errorCode?: string | null | undefined; nextState: string }> = []
    const makeSpySpan = (): ActiveRunSpan => ({
      traceId: null,
      recordRetrieval() {},
      recordPolicyGate(params) {
        recordedGates.push({ targetStatus: params.targetStatus, reason: params.reason })
      },
      recordToolCall() {},
      recordRecovery(params) {
        recordedRecoveries.push({ errorCode: params.errorCode, nextState: params.nextState })
      },
      end() {},
    })
    const spyTracing: TraceBoundary = {
      startHealth: () => () => {},
      startIntakeExtract: () => () => {},
      startIntakeConfirm: () => () => {},
      startRetrieval: () => () => {},
      startAssignmentRun: () => Object.assign(() => {}, makeSpySpan()),
      startWorkflowRun: () => makeSpySpan(),
      async shutdown() {},
    }
    const nullLocationCase = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Pipe leak without location',
      categoryId: 'CAT-WATER',
      broadLocation: null,
      idempotencyKey: 'create-t13-null-loc',
    })
    const runNullLoc = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runNullLoc,
        grievanceId: nullLocationCase.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runNullLoc,
        requestId: 'req-t13-null-loc',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-null-loc',
        checkpoint: { confidence: 0.95 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const tracedOrch = createWorkflowOrchestrator({
      runs,
      grievances,
      policies: scopedPolicies,
      history,
      dispatchAdapter,
      tracing: spyTracing,
      now: () => new Date('2026-12-29T18:05:00.000Z'),
    })
    const nullLocOutcome = await tracedOrch.processNext()
    expect(nullLocOutcome.status).toBe('REVIEW')
    if (nullLocOutcome.status === 'REVIEW') {
      expect(nullLocOutcome.reason).toBe('UNKNOWN_JURISDICTION')
    }
    expect(recordedGates.at(-1)).toEqual({ targetStatus: 'HUMAN_REVIEW', reason: 'UNKNOWN_JURISDICTION' })
    const nullLocRun = await runs.getRun(runNullLoc)
    expect(nullLocRun?.state).toBe('REVIEW')

    const missingDeptPolicies: PolicyRepository = {
      ...scopedPolicies,
      async getDepartmentById() {
        return null
      },
    }
    const missingDeptCase = await grievances.createGrievance(CITIZEN_CALLER, {
      description: 'Pipe leak with missing department record',
      categoryId: 'CAT-WATER',
      broadLocation: 'Nanded',
      idempotencyKey: 'create-t13-missing-dept',
    })
    const runMissingDept = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runMissingDept,
        grievanceId: missingDeptCase.grievanceId,
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runMissingDept,
        requestId: 'req-t13-missing-dept',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-missing-dept',
        checkpoint: { confidence: 0.95 },
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const missingDeptOrch = createWorkflowOrchestrator({
      runs,
      grievances,
      policies: missingDeptPolicies,
      history,
      dispatchAdapter,
      tracing: spyTracing,
      now: () => new Date('2026-12-29T18:05:00.000Z'),
    })
    const missingDeptOutcome = await missingDeptOrch.processNext()
    expect(missingDeptOutcome.status).toBe('REVIEW')
    if (missingDeptOutcome.status === 'REVIEW') {
      expect(missingDeptOutcome.reason).toBe('UNKNOWN_JURISDICTION')
    }
    expect(recordedGates.at(-1)).toEqual({ targetStatus: 'HUMAN_REVIEW', reason: 'UNKNOWN_JURISDICTION' })
    const missingDeptRun = await runs.getRun(runMissingDept)
    expect(missingDeptRun?.state).toBe('REVIEW')

    // 3. Raw error message sanitized to safe errorCode (never leaked into DB/events/traces)
    //    and DomainError propagates its safe error code to recovery telemetry.
    const crashingGrievances = {
      ...grievances,
      async getGrievanceForWorkflow() {
        throw new Error('SECRET_DB_PASSWORD_LEAK_12345')
      },
    }
    const runErr = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runErr,
        grievanceId: randomUUID(),
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runErr,
        requestId: 'req-t13-3',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-err',
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const crashOrch = createWorkflowOrchestrator({
      runs,
      grievances: crashingGrievances,
      policies: scopedPolicies,
      history,
      dispatchAdapter,
      tracing: spyTracing,
      now: () => new Date('2026-12-29T18:05:00.000Z'),
    })
    const errOutcome = await crashOrch.processNext()
    expect(errOutcome.status).toBe('RETRY')
    if (errOutcome.status === 'RETRY') {
      expect(errOutcome.errorCode).toBe('WORKFLOW_ERROR')
    }
    const errRun = await runs.getRun(runErr)
    expect(errRun?.lastErrorCode).toBe('WORKFLOW_ERROR')
    expect(recordedRecoveries.at(-1)).toEqual({ errorCode: 'WORKFLOW_ERROR', nextState: 'RETRY' })

    const domainErrGrievances = {
      ...grievances,
      async getGrievanceForWorkflow() {
        throw new DomainError('CONFLICT', 'Stale version conflict')
      },
    }
    const runDomainErr = randomUUID()
    await runs.withTransaction(tx =>
      tx.insertRun({
        runId: runDomainErr,
        grievanceId: randomUUID(),
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runDomainErr,
        requestId: 'req-t13-domain-err',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-domain-err',
        at: '2026-12-29T18:00:00.000Z',
      }),
    )
    const domainCrashOrch = createWorkflowOrchestrator({
      runs,
      grievances: domainErrGrievances,
      policies: scopedPolicies,
      history,
      dispatchAdapter,
      tracing: spyTracing,
      now: () => new Date('2026-12-29T18:05:00.000Z'),
    })
    const domainErrOutcome = await domainCrashOrch.processNext()
    expect(domainErrOutcome.status).toBe('RETRY')
    if (domainErrOutcome.status === 'RETRY') {
      expect(domainErrOutcome.errorCode).toBe('CONFLICT')
    }
    const domainErrRun = await runs.getRun(runDomainErr)
    expect(domainErrRun?.lastErrorCode).toBe('CONFLICT')
    expect(recordedRecoveries.at(-1)).toEqual({ errorCode: 'CONFLICT', nextState: 'RETRY' })

    // 4. Expired-lease exhausted RUNNING run is reaped to FAILED
    const runStuck = randomUUID()
    await runs.withTransaction(async tx => {
      await tx.insertRun({
        runId: runStuck,
        grievanceId: randomUUID(),
        conversationId: null,
        workflow: 'ASSIGNMENT',
        state: 'PENDING',
        traceId: runStuck,
        requestId: 'req-t13-4',
        policyVersion: 'policy-v1',
        idempotencyKey: 'run-t13-stuck',
        maxAttempts: 1,
        at: '2026-12-29T17:00:00.000Z',
      })
    })
    await runs.claimNextRun({
      leaseOwner: 'dead-worker',
      leaseDurationMs: 1_000,
      nowIso: '2026-12-29T17:00:00.000Z',
    })
    await orchestrator.processNext()
    const reaped = await runs.getRun(runStuck)
    expect(reaped?.state).toBe('FAILED')
    expect(reaped?.lastErrorCode).toBe('LEASE_EXHAUSTED')
  })

  it('T13 R11 end-to-end confidence flow: assignment, eligible auto-resolution, sensitive guard, uncertain/invalid fail-closed, and editDraft clear', async () => {
    const basePolicies = createTestPolicies()
    const assignOnlyCategory: CategoryPolicy = {
      categoryId: 'CAT-ASSIGN-ONLY',
      category: 'Roads',
      subcategory: 'Major bridge repair',
      responsibleDepartmentId: 'DEPT-WATER',
      defaultAssignee: 'officer-water-1',
      slaDays: 5,
      defaultPriority: 'MEDIUM',
      sensitive: false,
      identityHiding: false,
      autoResolutionAllowed: false,
      policyNote: 'Assignment only, human resolution required',
      policyVersion: 'policy-v1',
    }
    const policies: PolicyRepository = {
      async getCategoryById(id) {
        if (id === 'CAT-ASSIGN-ONLY') return assignOnlyCategory
        return basePolicies.getCategoryById(id)
      },
      async listCategories(input) {
        const base = await basePolicies.listCategories(input)
        return { items: [...base.items, assignOnlyCategory], nextCursor: null }
      },
      async getDepartmentById(id) {
        return basePolicies.getDepartmentById(id)
      },
      async listDepartments(input) {
        return basePolicies.listDepartments(input)
      },
    }

    const dispatchAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        return {
          status: 'COMPLETED',
          receiptId: '00000000-0000-4000-8000-000000000123',
          outcome: 'Simulated completion receipt',
          at: '2026-12-29T18:00:00.000Z',
        }
      },
    }

    const runScenario = async (params: {
      categoryId: string
      confidence: number | null | undefined
      manualEditAfterExtract?: string
      malformedFallback?: boolean
    }) => {
      const grievanceStore = createInMemoryGrievanceStore()
      const grievances = createGrievanceService({ store: grievanceStore, policies, dispatchAdapter })
      const runs = createInMemoryRunStore()
      const history = await createTestHistory()
      const intake = createIntakeService({
        store: createInMemoryConversationStore(),
        policies,
        grievances,
        runs,
        now: () => new Date('2026-12-29T18:00:00.000Z'),
        extractor: {
          async extract() {
            return {
              reply: 'Review draft',
              draft: {
                description: 'Broken water main near Ward 12 market',
                categoryId: params.categoryId,
                location: 'Nanded',
                urgency: 'HIGH',
              },
              confidence: params.confidence,
              malformedFallback: params.malformedFallback ?? false,
            }
          },
        },
      })
      const { conversationId } = await intake.startConversation(CITIZEN_CALLER, {
        language: 'en',
        idempotencyKey: randomUUID(),
      })
      const msg = await intake.postMessage(CITIZEN_CALLER, conversationId, {
        text: 'Broken water main near Ward 12 market in Nanded',
        source: 'text',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      })
      let confirmVersion = msg.draftVersion
      if (params.manualEditAfterExtract) {
        const edited = await intake.editDraft(CITIZEN_CALLER, conversationId, {
          expectedVersion: msg.draftVersion,
          idempotencyKey: randomUUID(),
          draft: {
            ...msg.draft,
            categoryId: params.manualEditAfterExtract,
          },
        })
        confirmVersion = edited.draftVersion
      }
      const sub = await intake.confirmDraft(CITIZEN_CALLER, conversationId, {
        draftVersion: confirmVersion,
        idempotencyKey: randomUUID(),
      })
      const orchestrator = createWorkflowOrchestrator({
        runs,
        grievances,
        policies,
        history,
        dispatchAdapter,
        now: () => new Date('2026-12-29T18:01:00.000Z'),
      })
      const outcome = await orchestrator.processNext()
      const detail = await grievances.getGrievanceDetail(CITIZEN_CALLER, sub.grievanceId)
      const storedRun = await runs.getRun(sub.runId)
      return { outcome, detail, storedRun }
    }

    // 1. Eligible routine with valid 0.92 confidence -> RESOLVED (never auto-closed)
    const resolved = await runScenario({ categoryId: 'CAT-WATER', confidence: 0.92 })
    expect(resolved.storedRun?.checkpoint.confidence).toBe(0.92)
    expect(resolved.outcome.status).toBe('RESOLVED')
    expect(resolved.detail.status).toBe('RESOLVED')

    // 2. Non-auto-resolvable routine with valid 0.92 confidence -> ASSIGNED only
    const assigned = await runScenario({ categoryId: 'CAT-ASSIGN-ONLY', confidence: 0.92 })
    expect(assigned.outcome.status).toBe('ASSIGNED')
    expect(assigned.detail.status).toBe('ASSIGNED')

    // 3. Sensitive complaint with 0.99 confidence -> HUMAN_REVIEW (SENSITIVE)
    const sensitive = await runScenario({ categoryId: 'CAT-SENSITIVE', confidence: 0.99 })
    expect(sensitive.outcome.status).toBe('REVIEW')
    if (sensitive.outcome.status === 'REVIEW') expect(sensitive.outcome.reason).toBe('SENSITIVE')
    expect(sensitive.detail.status).toBe('HUMAN_REVIEW')

    // 4. Below threshold (0.79) -> HUMAN_REVIEW (UNCERTAIN)
    const low = await runScenario({ categoryId: 'CAT-WATER', confidence: 0.79 })
    expect(low.outcome.status).toBe('REVIEW')
    if (low.outcome.status === 'REVIEW') expect(low.outcome.reason).toBe('UNCERTAIN')

    // 5. Missing, undefined, out-of-range, NaN, and fallback -> fail closed to null / HUMAN_REVIEW (UNCERTAIN)
    for (const bad of [null, undefined, 1.5, -0.1, Number.NaN]) {
      const res = await runScenario({ categoryId: 'CAT-WATER', confidence: bad })
      expect(res.storedRun?.checkpoint.confidence).toBeNull()
      expect(res.outcome.status).toBe('REVIEW')
      if (res.outcome.status === 'REVIEW') expect(res.outcome.reason).toBe('UNCERTAIN')
    }
    const fallbackRes = await runScenario({ categoryId: 'CAT-WATER', confidence: 0.95, malformedFallback: true })
    expect(fallbackRes.storedRun?.checkpoint.confidence).toBeNull()
    expect(fallbackRes.outcome.status).toBe('REVIEW')

    // 6. Manual citizen editDraft attempting sensitive -> routine keeps AI-assigned SENSITIVE category and clears confidence -> HUMAN_REVIEW
    const swapped = await runScenario({
      categoryId: 'CAT-SENSITIVE',
      confidence: 0.99,
      manualEditAfterExtract: 'CAT-WATER',
    })
    expect(swapped.storedRun?.checkpoint.confidence).toBeNull()
    expect(swapped.outcome.status).toBe('REVIEW')
    if (swapped.outcome.status === 'REVIEW') expect(swapped.outcome.reason).toBe('SENSITIVE')
  })
})
