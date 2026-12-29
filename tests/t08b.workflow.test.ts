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
import type {
  CategoryPolicy,
  DepartmentDetail,
  PolicyRepository,
} from '../apps/api/src/modules/policy/index.js'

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
})
