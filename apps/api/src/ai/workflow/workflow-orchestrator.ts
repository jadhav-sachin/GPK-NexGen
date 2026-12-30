import { randomUUID } from 'node:crypto'
import type { GoogleGenAI } from '@google/genai'
import { AI_SYSTEM_ACTOR } from '../../modules/auth/index.js'
import type { SimulatedDispatchAdapter } from '../../modules/dispatch/index.js'
import type { GrievanceService, SystemCaller } from '../../modules/grievances/index.js'
import type { HistoryService } from '../../modules/history/index.js'
import {
  DomainError,
  evaluatePolicyGate,
  isJurisdictionCompatible,
  type PolicyRepository,
  type ReviewReason,
} from '../../modules/policy/index.js'
import {
  authorizeToolAction,
  inspectUntrustedContent,
  type SecurityEventStore,
} from '../../modules/security/index.js'
import { normalizeExtractionConfidence } from '../intake/index.js'
import type { ActiveRunSpan, TraceBoundary } from '../tracing/index.js'
import { deriveStepKey } from './assignment-orchestrator.js'
import { createValidatedToolRegistry } from './tool-registry.js'
import { createBoundedToolSelector } from './tool-selector.js'
import type { RunStore, StoredAgentRun } from './types.js'

export type WorkflowRunOutcome =
  | { readonly status: 'IDLE' }
  | {
      readonly status: 'RESOLVED'
      readonly runId: string
      readonly grievanceId: string
      readonly departmentId: string
      readonly policyVersion: string
      readonly workOrderId: string
      readonly receiptId: string
      readonly resolutionVersion: number
      readonly evidenceIds: readonly string[]
    }
  | {
      readonly status: 'ASSIGNED'
      readonly runId: string
      readonly grievanceId: string
      readonly departmentId: string
      readonly policyVersion: string
      readonly workOrderId: string
      readonly receiptId: string
      readonly evidenceIds: readonly string[]
    }
  | {
      readonly status: 'REVIEW'
      readonly runId: string
      readonly grievanceId: string
      readonly reason: ReviewReason
      readonly policyVersion: string | null
    }
  | {
      readonly status: 'RETRY'
      readonly runId: string
      readonly grievanceId: string
      readonly errorCode: string
    }
  | {
      readonly status: 'FAILED'
      readonly runId: string
      readonly grievanceId: string
      readonly errorCode: string
    }

const DEFAULT_LEASE_MS = 30_000
const DEFAULT_RETRY_DELAY_MS = 5_000

export type WorkflowOrchestratorOptions = {
  readonly runs: RunStore
  readonly grievances: GrievanceService
  readonly policies: PolicyRepository
  readonly history: HistoryService
  readonly dispatchAdapter: SimulatedDispatchAdapter
  readonly tracing?: TraceBoundary | undefined
  readonly security?: SecurityEventStore | undefined
  readonly gemini?: Pick<GoogleGenAI, 'models'> | undefined
  readonly geminiModel?: string | undefined
  readonly leaseOwner?: string
  readonly leaseDurationMs?: number
  readonly retryDelayMs?: number
  readonly now?: () => Date
}

function makeSystemCaller(run: StoredAgentRun, tool: string): SystemCaller {
  return {
    kind: 'system',
    actor: AI_SYSTEM_ACTOR,
    requestId: run.requestId,
    runId: run.runId,
    model: null,
    tool,
  }
}

/**
 * T08b full workflow orchestrator:
 * - Integrates T07 historical retrieval, current-policy & jurisdiction lookup,
 *   mock dispatch with work-order receipts, and permitted routine auto-resolution
 *   with durable notifications.
 * - Never auto-closes: closure is only via versioned resolution confirmation or
 *   authorized human action.
 * - Sensitive, identity-hiding, uncertain, conflicting, or failed-dispatch cases
 *   route safely to HUMAN_REVIEW.
 */
export function createWorkflowOrchestrator(options: WorkflowOrchestratorOptions) {
  const {
    runs,
    grievances,
    policies,
    history,
    dispatchAdapter,
    tracing,
    leaseOwner = `worker-${randomUUID().slice(0, 8)}`,
    leaseDurationMs = DEFAULT_LEASE_MS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  } = options
  const now = options.now ?? (() => new Date())
  const tools = createValidatedToolRegistry({
    history,
    policies,
    grievances,
    dispatchAdapter,
  })
  const toolSelector = createBoundedToolSelector({
    gemini: options.gemini,
    model: options.geminiModel,
    securityStore: options.security,
  })

  async function processClaimedRun(
    run: StoredAgentRun,
    runSpan?: ActiveRunSpan,
  ): Promise<WorkflowRunOutcome> {
    const traceIdPatch = runSpan?.traceId ? { traceId: runSpan.traceId } : {}
    if (!run.grievanceId) {
      const at = now().toISOString()
      await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: 'FAILED',
          ...traceIdPatch,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: 'MISSING_GRIEVANCE',
          finishedAt: at,
          updatedAt: at,
        })
        if (!updated) return
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_missing_grievance'),
          runId: run.runId,
          step: 'POLICY',
          state: 'FAILED',
          reason: null,
          metadata: { errorCode: 'MISSING_GRIEVANCE' },
          at,
        })
      })
      return {
        status: 'FAILED',
        runId: run.runId,
        grievanceId: '',
        errorCode: 'MISSING_GRIEVANCE',
      }
    }

    const grievanceId = run.grievanceId

    try {
      const grievance = await grievances.getGrievanceForWorkflow(
        makeSystemCaller(run, 'grievances.get'),
        grievanceId,
      )
      if (!grievance) {
        const at = now().toISOString()
        await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'FAILED',
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: 'GRIEVANCE_NOT_FOUND',
            finishedAt: at,
            updatedAt: at,
          })
          if (!updated) return
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_grievance_not_found'),
            runId: run.runId,
            step: 'POLICY',
            state: 'FAILED',
            reason: null,
            metadata: { errorCode: 'GRIEVANCE_NOT_FOUND' },
            at,
          })
        })
        return {
          status: 'FAILED',
          runId: run.runId,
          grievanceId,
          errorCode: 'GRIEVANCE_NOT_FOUND',
        }
      }

      // X02: Inspect untrusted complaint text; flag injection signals while preserving genuine grievance.
      const inspection = inspectUntrustedContent(grievance.description)
      if (inspection.flagged && options.security) {
        await options.security.record({
          requestId: run.requestId,
          actor: 'AI_SYSTEM',
          action: 'workflow_untrusted_content_flagged',
          tool: null,
          outcome: 'FLAGGED',
          severity: inspection.severity ?? 'HIGH',
          signals: inspection.signals,
          sanitizedReason: inspection.sanitizedSummary,
          policyVersion: grievance.policyVersion,
          grievanceId,
        }).catch(() => {})
      }

      // Step 1: T07 Historical Retrieval (genuine evidence lookup)
      const retrievalArgs = {
        query: grievance.description,
        categoryId: grievance.categoryId ?? undefined,
        limit: 5,
      }
      const retrievalRes = await tools.searchHistoricalEvidence(retrievalArgs)
      const evidenceIds = retrievalRes.result.evidenceIds
      runSpan?.recordRetrieval({
        retrievalMode:
          retrievalRes.result.retrieval === 'VECTOR' || retrievalRes.result.retrieval === 'KEYWORD'
            ? retrievalRes.result.retrieval
            : 'NONE',
        fallbackReason: retrievalRes.result.fallbackReason,
        evidenceIds,
        totalMatches: retrievalRes.result.totalMatches,
        insufficientEvidence: retrievalRes.result.totalMatches === 0,
      })
      const retrievalAt = now().toISOString()
      await runs.withTransaction(async tx => {
        await tx.recordToolExecution({
          executionId: deriveStepKey(run.runId, 'tool_retrieval'),
          runId: run.runId,
          tool: 'search_historical_evidence',
          arguments: retrievalArgs,
          result: retrievalRes.result,
          outcome: retrievalRes.outcome,
          idempotencyKey: deriveStepKey(run.runId, 'idem_tool_retrieval'),
          at: retrievalAt,
        })
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_retrieval'),
          runId: run.runId,
          step: 'RETRIEVAL',
          state: 'RUNNING',
          reason: null,
          evidenceIds,
          metadata: {
            retrieval: retrievalRes.result.retrieval,
            fallbackReason: retrievalRes.result.fallbackReason,
            totalMatches: retrievalRes.result.totalMatches,
          },
          at: retrievalAt,
        })
      })

      // Step 2: Current-Policy & Department/Jurisdiction Lookup
      const lookupArgs = {
        categoryId: grievance.categoryId ?? '',
        locality: grievance.location ?? null,
      }
      const lookupRes = await tools.lookupDepartmentPolicy(lookupArgs)
      runSpan?.recordToolCall({
        tool: 'lookup_department_policy',
        outcome: lookupRes.outcome,
        departmentId: lookupRes.result.departmentId,
        decisionSummary: lookupRes.result.found
          ? `Policy lookup resolved ${lookupRes.result.departmentId}`
          : 'Policy lookup returned no matching category policy',
      })
      const lookupAt = now().toISOString()
      await runs.withTransaction(async tx => {
        await tx.recordToolExecution({
          executionId: deriveStepKey(run.runId, 'tool_policy_lookup'),
          runId: run.runId,
          tool: 'lookup_department_policy',
          arguments: lookupArgs,
          result: lookupRes.result,
          outcome: lookupRes.outcome,
          idempotencyKey: deriveStepKey(run.runId, 'idem_tool_policy_lookup'),
          at: lookupAt,
        })
      })

      const category = grievance.categoryId
        ? await policies.getCategoryById(grievance.categoryId)
        : null
      const department = category
        ? await policies.getDepartmentById(category.responsibleDepartmentId)
        : null

      // Reopened/disputed cases must never be auto-resolved; keep them in human review.
      if (grievance.status === 'REOPENED') {
        const activePolicyVersion = category?.policyVersion ?? null
        runSpan?.recordPolicyGate({
          targetStatus: 'HUMAN_REVIEW',
          reason: 'DISPUTE',
          policyVersion: activePolicyVersion,
          sensitive: category?.sensitive,
          identityHiding: category?.identityHiding,
          autoResolutionAllowed: category?.autoResolutionAllowed,
          decisionSummary: 'Reopened grievance routed to HUMAN_REVIEW (DISPUTE)',
        })
        await grievances.routeFailedActionToReview(makeSystemCaller(run, 'grievances.routeFailedActionToReview'), grievanceId, {
          expectedVersion: grievance.version,
          idempotencyKey: deriveStepKey(run.runId, 'reopened_review'),
          reason: 'DISPUTE',
          summary: grievance.summary ?? grievance.description.slice(0, 140),
        })
        const at = now().toISOString()
        await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'REVIEW',
            ...traceIdPatch,
            policyVersion: activePolicyVersion,
            checkpoint: { ...run.checkpoint, policyVersion: activePolicyVersion, outcome: 'HUMAN_REVIEW' },
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: null,
            finishedAt: at,
            updatedAt: at,
          })
          if (!updated) return
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_reopened_review'),
            runId: run.runId,
            step: 'POLICY',
            state: 'REVIEW',
            reason: 'DISPUTE',
            evidenceIds,
            metadata: { policyVersion: activePolicyVersion },
            at,
          })
        })
        return {
          status: 'REVIEW',
          runId: run.runId,
          grievanceId,
          reason: 'DISPUTE',
          policyVersion: activePolicyVersion,
        }
      }

      // Fail closed when location or responsible department is missing (matching assignment-orchestrator & assessAndGate).
      const jurisdictionKnown = Boolean(
        department &&
          grievance.location &&
          isJurisdictionCompatible(department, grievance.location),
      )

      const confidence = normalizeExtractionConfidence(run.checkpoint.confidence)
      const gate = evaluatePolicyGate({
        policy: category,
        confidence,
        conflictingEvidence: run.checkpoint.conflictingEvidence ?? false,
        jurisdictionKnown,
      })

      if (gate.targetStatus === 'HUMAN_REVIEW') {
        const reviewCaller = makeSystemCaller(run, 'grievances.assessAndGate')
        const reviewReason = gate.reason ?? 'UNKNOWN_POLICY'
        const activePolicyVersion = category?.policyVersion ?? null
        runSpan?.recordPolicyGate({
          targetStatus: 'HUMAN_REVIEW',
          reason: reviewReason,
          policyVersion: activePolicyVersion,
          sensitive: category?.sensitive,
          identityHiding: category?.identityHiding,
          autoResolutionAllowed: category?.autoResolutionAllowed,
          decisionSummary: `Policy gate routed case to HUMAN_REVIEW (${reviewReason})`,
        })
        if (grievance.status === 'SUBMITTED' || grievance.status === 'ASSESSING') {
          await grievances.assessAndGate(reviewCaller, {
            grievanceId,
            categoryId: grievance.categoryId,
            confidence,
            conflictingEvidence: run.checkpoint.conflictingEvidence ?? false,
            expectedVersion: grievance.version,
            idempotencyKey: deriveStepKey(run.runId, 'assess_review'),
            summary: grievance.summary ?? grievance.description.slice(0, 140),
          })
        }
        const at = now().toISOString()
        await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'REVIEW',
            ...traceIdPatch,
            policyVersion: activePolicyVersion,
            checkpoint: {
              ...run.checkpoint,
              policyVersion: activePolicyVersion,
              outcome: 'HUMAN_REVIEW',
            },
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: null,
            finishedAt: at,
            updatedAt: at,
          })
          if (!updated) return
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_policy_review'),
            runId: run.runId,
            step: 'POLICY',
            state: 'REVIEW',
            reason: reviewReason,
            evidenceIds,
            metadata: { policyVersion: activePolicyVersion },
            at,
          })
        })
        return {
          status: 'REVIEW',
          runId: run.runId,
          grievanceId,
          reason: reviewReason,
          policyVersion: activePolicyVersion,
        }
      }

      const activeCategory = category!
      const activeDepartment = department!
      const activePolicyVersion = activeCategory.policyVersion
      runSpan?.recordPolicyGate({
        targetStatus: 'ASSIGNED',
        policyVersion: activePolicyVersion,
        sensitive: activeCategory.sensitive,
        identityHiding: activeCategory.identityHiding,
        autoResolutionAllowed: activeCategory.autoResolutionAllowed,
        decisionSummary: `Policy gate approved ${activeCategory.autoResolutionAllowed ? 'routine auto-resolution' : 'assignment'} under ${activeDepartment.departmentId}`,
      })

      // Step 3: Eligible Routine Case -> Assess & Assign (if needed)
      const assignCaller = makeSystemCaller(run, 'grievances.assignGrievance')
      let latestVersion = grievance.version
      if (grievance.status === 'SUBMITTED') {
        const assessed = await grievances.assessAndGate(assignCaller, {
          grievanceId,
          categoryId: grievance.categoryId,
          confidence,
          conflictingEvidence: false,
          expectedVersion: grievance.version,
          idempotencyKey: deriveStepKey(run.runId, 'assess_eligible'),
          summary: grievance.summary ?? grievance.description.slice(0, 140),
        })
        latestVersion = assessed.version
      }
      const afterAssess = await grievances.getGrievanceForWorkflow(assignCaller, grievanceId)
      if (afterAssess && afterAssess.status === 'ASSESSING') {
        const assigned = await grievances.assignGrievance(assignCaller, grievanceId, {
          departmentId: activeDepartment.departmentId,
          assignee: activeCategory.defaultAssignee,
          reason: `Assigned to ${activeDepartment.departmentName} under policy ${activePolicyVersion}`,
          expectedVersion: afterAssess.version,
          idempotencyKey: deriveStepKey(run.runId, 'assign'),
        })
        latestVersion = assigned.version
      } else if (afterAssess) {
        latestVersion = afterAssess.version
      }

      // Step 4: Mock Dispatch & Work-Order Receipt (idempotent)
      if (activeCategory.autoResolutionAllowed) {
        const progressed = await grievances.startProgress(assignCaller, grievanceId, {
          expectedVersion: latestVersion,
          idempotencyKey: deriveStepKey(run.runId, 'start_progress'),
        })
        latestVersion = progressed.version
      }
      const dispatchAction = activeCategory.autoResolutionAllowed ? 'RESOLUTION' : 'ROUTING'
      const dispatchArgs = {
        grievanceId,
        action: dispatchAction,
        expectedVersion: latestVersion,
        idempotencyKey: deriveStepKey(run.runId, 'work_order'),
      } as const

      const dispatchRes = await tools.dispatchMockWorkOrder(
        makeSystemCaller(run, 'dispatch_mock_work_order'),
        dispatchArgs,
      )
      runSpan?.recordToolCall({
        tool: 'dispatch_mock_work_order',
        outcome: dispatchRes.outcome,
        workOrderId: dispatchRes.result.workOrderId,
        receiptId: dispatchRes.result.receiptId,
        departmentId: activeDepartment.departmentId,
        errorCode: dispatchRes.result.failureReason,
        decisionSummary: dispatchRes.outcome === 'SUCCEEDED'
          ? `Simulated ${dispatchAction} work order completed`
          : `Simulated ${dispatchAction} work order ended with ${dispatchRes.outcome}`,
      })
      const dispatchAt = now().toISOString()
      await runs.withTransaction(async tx => {
        await tx.recordToolExecution({
          executionId: deriveStepKey(run.runId, 'tool_dispatch'),
          runId: run.runId,
          tool: 'dispatch_mock_work_order',
          arguments: dispatchArgs,
          result: dispatchRes.result,
          outcome: dispatchRes.outcome,
          idempotencyKey: deriveStepKey(run.runId, 'idem_tool_dispatch'),
          at: dispatchAt,
        })
      })

      if (
        dispatchRes.outcome === 'FAILED' ||
        !dispatchRes.result.receiptId ||
        !dispatchRes.result.workOrderId
      ) {
        await tools.routeToHumanReview(makeSystemCaller(run, 'route_to_human_review'), {
          grievanceId,
          reason: 'FAILED_ACTION',
          expectedVersion: latestVersion,
          summary: grievance.summary ?? grievance.description.slice(0, 140),
          idempotencyKey: deriveStepKey(run.runId, 'failed_dispatch_review'),
        })
        runSpan?.recordToolCall({
          tool: 'route_to_human_review',
          outcome: 'REVIEW',
          workOrderId: dispatchRes.result.workOrderId,
          errorCode: 'FAILED_ACTION',
          decisionSummary: 'Routed failed mock dispatch to HUMAN_REVIEW',
        })
        const at = now().toISOString()
        await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'REVIEW',
            ...traceIdPatch,
            policyVersion: activePolicyVersion,
            checkpoint: {
              ...run.checkpoint,
              policyVersion: activePolicyVersion,
              departmentId: activeDepartment.departmentId,
              workOrderId: dispatchRes.result.workOrderId,
              outcome: 'FAILED_DISPATCH',
            },
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: dispatchRes.result.failureReason ?? 'DISPATCH_FAILED',
            finishedAt: at,
            updatedAt: at,
          })
          if (!updated) return
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_dispatch_failed'),
            runId: run.runId,
            step: 'EXECUTION',
            state: 'REVIEW',
            reason: 'FAILED_ACTION',
            evidenceIds,
            metadata: {
              workOrderId: dispatchRes.result.workOrderId,
              failureReason: dispatchRes.result.failureReason,
            },
            at,
          })
        })
        return {
          status: 'REVIEW',
          runId: run.runId,
          grievanceId,
          reason: 'FAILED_ACTION',
          policyVersion: activePolicyVersion,
        }
      }

      // Step 5: A work-order dispatch receipt confirms routing/dispatch only,
      // never completed fieldwork or operational fulfillment. Only invoke
      // resolve_routine_grievance when the dispatch result carries an explicit
      // verified completion signal AND policy permits auto-resolution.
      const isVerifiedCompletion =
        'completed' in dispatchRes.result &&
        (dispatchRes.result as { completed?: unknown }).completed === true
      const resolveAuth = authorizeToolAction({
        actor: 'AI_SYSTEM',
        tool: 'resolve_routine_grievance',
        policy: activeCategory,
      })
      if (isVerifiedCompletion && activeCategory.autoResolutionAllowed && resolveAuth.allowed) {
        if (options.gemini) {
          await toolSelector.selectTool({
            requestId: run.requestId,
            grievanceId,
            description: grievance.description,
            step: 'EXECUTION',
            policy: activeCategory,
            hasWorkOrderReceipt: true,
            confidence,
            conflictingEvidence: run.checkpoint.conflictingEvidence ?? false,
            jurisdictionKnown,
          })
        }
        const resolveArgs = {
          grievanceId,
          workOrderId: dispatchRes.result.workOrderId,
          resolution: `Mock ${dispatchAction.toLowerCase()} completed for ${activeCategory.category} (${activeDepartment.departmentName}).`,
          evidence:
            evidenceIds.length > 0
              ? `Historical evidence: ${evidenceIds.join(', ')}; receipt: ${dispatchRes.result.receiptId}`
              : `Work-order receipt: ${dispatchRes.result.receiptId}`,
          expectedVersion: latestVersion,
          idempotencyKey: deriveStepKey(run.runId, 'resolve_grievance'),
        }
        const resolveRes = await tools.resolveRoutineGrievance(
          makeSystemCaller(run, 'resolve_routine_grievance'),
          resolveArgs,
        )
        runSpan?.recordToolCall({
          tool: 'resolve_routine_grievance',
          outcome: resolveRes.outcome,
          workOrderId: dispatchRes.result.workOrderId,
          receiptId: dispatchRes.result.receiptId,
          departmentId: activeDepartment.departmentId,
          resolutionVersion: resolveRes.result.resolutionVersion,
          decisionSummary: 'Routine grievance moved to RESOLVED pending confirmation (never auto-closed)',
        })
        const resolveAt = now().toISOString()
        await runs.withTransaction(async tx => {
          await tx.recordToolExecution({
            executionId: deriveStepKey(run.runId, 'tool_resolve'),
            runId: run.runId,
            tool: 'resolve_routine_grievance',
            arguments: resolveArgs,
            result: resolveRes.result,
            outcome: resolveRes.outcome,
            idempotencyKey: deriveStepKey(run.runId, 'idem_tool_resolve'),
            at: resolveAt,
          })
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'SUCCEEDED',
            ...traceIdPatch,
            policyVersion: activePolicyVersion,
            checkpoint: {
              ...run.checkpoint,
              policyVersion: activePolicyVersion,
              departmentId: activeDepartment.departmentId,
              workOrderId: dispatchRes.result.workOrderId,
              receiptId: dispatchRes.result.receiptId,
              outcome: 'ASSIGNED',
            },
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: null,
            finishedAt: resolveAt,
            updatedAt: resolveAt,
          })
          if (!updated) return
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_resolved'),
            runId: run.runId,
            step: 'EXECUTION',
            state: 'SUCCEEDED',
            reason: null,
            evidenceIds,
            metadata: {
              workOrderId: dispatchRes.result.workOrderId,
              receiptId: dispatchRes.result.receiptId,
              resolutionVersion: resolveRes.result.resolutionVersion,
            },
            at: resolveAt,
          })
        })
        return {
          status: 'RESOLVED',
          runId: run.runId,
          grievanceId,
          departmentId: activeDepartment.departmentId,
          policyVersion: activePolicyVersion,
          workOrderId: dispatchRes.result.workOrderId,
          receiptId: dispatchRes.result.receiptId,
          resolutionVersion: resolveRes.result.resolutionVersion ?? 1,
          evidenceIds,
        }
      }

      // Non-auto-resolvable eligible case: stays ASSIGNED with work order receipt
      const at = now().toISOString()
      await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: 'SUCCEEDED',
          ...traceIdPatch,
          policyVersion: activePolicyVersion,
          checkpoint: {
            ...run.checkpoint,
            policyVersion: activePolicyVersion,
            departmentId: activeDepartment.departmentId,
            workOrderId: dispatchRes.result.workOrderId,
            receiptId: dispatchRes.result.receiptId,
            outcome: 'ASSIGNED',
          },
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
          finishedAt: at,
          updatedAt: at,
        })
        if (!updated) return
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_assigned'),
          runId: run.runId,
          step: 'EXECUTION',
          state: 'SUCCEEDED',
          reason: null,
          evidenceIds,
          metadata: {
            workOrderId: dispatchRes.result.workOrderId,
            receiptId: dispatchRes.result.receiptId,
          },
          at,
        })
      })
      return {
        status: 'ASSIGNED',
        runId: run.runId,
        grievanceId,
        departmentId: activeDepartment.departmentId,
        policyVersion: activePolicyVersion,
        workOrderId: dispatchRes.result.workOrderId,
        receiptId: dispatchRes.result.receiptId,
        evidenceIds,
      }
    } catch (error) {
      const errorCode = error instanceof DomainError ? error.code : 'WORKFLOW_ERROR'
      const at = now()
      const atIso = at.toISOString()
      const exhausted = run.attempts >= run.maxAttempts
      const nextState = exhausted ? 'FAILED' : 'RETRY'
      const nextAttemptAt = new Date(at.getTime() + retryDelayMs).toISOString()
      runSpan?.recordRecovery({
        attempt: run.attempts,
        maxAttempts: run.maxAttempts,
        nextState,
        errorCode,
        recovered: false,
        decisionSummary: exhausted
          ? `Workflow exhausted ${run.maxAttempts} attempt(s)`
          : `Workflow scheduled for retry ${run.attempts}/${run.maxAttempts}`,
      })

      await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: nextState,
          ...traceIdPatch,
          leaseOwner: null,
          leaseExpiresAt: null,
          nextAttemptAt: exhausted ? atIso : nextAttemptAt,
          lastErrorCode: errorCode,
          finishedAt: exhausted ? atIso : null,
          updatedAt: atIso,
        })
        if (!updated) return
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, `event_error_${run.attempts}`),
          runId: run.runId,
          step: 'EXECUTION',
          state: nextState,
          reason: null,
          metadata: { errorCode, attempt: run.attempts, maxAttempts: run.maxAttempts },
          at: atIso,
        })
      })

      return {
        status: exhausted ? 'FAILED' : 'RETRY',
        runId: run.runId,
        grievanceId,
        errorCode,
      }
    }
  }

  return {
    async processNext(): Promise<WorkflowRunOutcome> {
      const current = now()
      const nowIso = current.toISOString()
      await runs.reapExhaustedRuns(nowIso)
      const claimed = await runs.claimNextRun({
        leaseOwner,
        leaseDurationMs,
        nowIso,
      })
      if (!claimed) {
        return { status: 'IDLE' }
      }
      const runSpan = tracing?.startWorkflowRun({
        requestId: claimed.requestId,
        runId: claimed.runId,
        grievanceId: claimed.grievanceId,
        workflow: 'FULL_WORKFLOW',
      })
      const result = await processClaimedRun(claimed, runSpan)
      runSpan?.end({
        outcome: result.status === 'IDLE' ? 'STALE_LEASE' : result.status,
        policyVersion:
          result.status === 'RESOLVED' || result.status === 'ASSIGNED' || result.status === 'REVIEW'
            ? result.policyVersion
            : null,
        reason: result.status === 'REVIEW' ? result.reason : null,
        decisionSummary:
          result.status === 'RESOLVED'
            ? `Workflow resolved routine case to RESOLVED (v${result.resolutionVersion})`
            : result.status === 'ASSIGNED'
              ? `Workflow assigned case to ${result.departmentId}`
              : result.status === 'REVIEW'
                ? `Workflow routed case to HUMAN_REVIEW (${result.reason})`
                : result.status === 'RETRY'
                  ? `Workflow scheduled for retry`
                  : result.status === 'FAILED'
                    ? `Workflow failed`
                    : 'Workflow idle',
      })
      return result
    },
  }
}
