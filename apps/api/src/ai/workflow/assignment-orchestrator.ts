import { createHash, randomUUID } from 'node:crypto'
import { AI_SYSTEM_ACTOR } from '../../modules/auth/index.js'
import type { GrievanceService, SystemCaller } from '../../modules/grievances/index.js'
import {
  evaluatePolicyGate,
  isJurisdictionCompatible,
  type PolicyRepository,
  type ReviewReason,
} from '../../modules/policy/index.js'
import type { ActiveRunSpan, TraceBoundary } from '../tracing/index.js'
import type { RunStore, StoredAgentRun } from './types.js'

/**
 * Derives a deterministic UUID from (runId, stepName) so crash recovery and
 * competing-worker retries never create duplicate assessments, work orders,
 * tool execution rows, or notifications.
 */
export function deriveStepKey(runId: string, stepName: string): string {
  const hex = createHash('sha256').update(`${runId}:${stepName}`).digest('hex')
  const part1 = hex.slice(0, 8)
  const part2 = hex.slice(8, 12)
  const part3 = `5${hex.slice(13, 16)}`
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  const part4 = `${variantNibble}${hex.slice(17, 20)}`
  const part5 = hex.slice(20, 32)
  return `${part1}-${part2}-${part3}-${part4}-${part5}`
}

export type AssignmentRunOutcome =
  | { readonly status: 'IDLE' }
  | {
      readonly status: 'ASSIGNED'
      readonly runId: string
      readonly grievanceId: string
      readonly departmentId: string
      readonly policyVersion: string
      readonly workOrderId: string
      readonly receiptId: string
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

export type AssignmentOrchestratorOptions = {
  readonly runs: RunStore
  readonly grievances: GrievanceService
  readonly policies: PolicyRepository
  readonly tracing?: TraceBoundary | undefined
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
 * T08a bounded assignment orchestrator ONLY:
 * - Reads persisted PENDING / due RETRY / expired-lease RUNNING assignment runs.
 * - Evaluates current category policy and department jurisdiction deterministically.
 * - Routes sensitive, identity-hiding, unknown, low-confidence, or conflicting cases safely to HUMAN_REVIEW.
 * - Persists exactly one simulated ROUTING work order & receipt for eligible assigned cases.
 * - Never performs RAG retrieval (T07), model tool selection, resolution (T08b), or closure.
 */
export function createAssignmentOrchestrator(options: AssignmentOrchestratorOptions) {
  const {
    runs,
    grievances,
    policies,
    tracing,
    leaseOwner = `worker-${randomUUID().slice(0, 8)}`,
    leaseDurationMs = DEFAULT_LEASE_MS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  } = options
  const now = options.now ?? (() => new Date())

  async function processClaimedRun(
    run: StoredAgentRun,
    runSpan?: ActiveRunSpan,
  ): Promise<AssignmentRunOutcome> {
    const traceIdPatch = runSpan?.traceId ? { traceId: runSpan.traceId } : {}
    if (!run.grievanceId) {
      const at = now().toISOString()
      const fenced = await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: 'FAILED',
          ...traceIdPatch,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastErrorCode: 'MISSING_GRIEVANCE',
          finishedAt: at,
          updatedAt: at,
        })
        if (!updated) return false
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_policy_missing'),
          runId: run.runId,
          step: 'POLICY',
          state: 'FAILED',
          reason: 'UNKNOWN_POLICY',
          metadata: { error: 'missing_grievance_id' },
          at,
        })
        return true
      })
      if (!fenced) return { status: 'IDLE' }
      return { status: 'FAILED', runId: run.runId, grievanceId: '', errorCode: 'MISSING_GRIEVANCE' }
    }

    const grievanceId = run.grievanceId
    const policyCaller = makeSystemCaller(run, 'assess_and_gate')

    // Read operational grievance fields (no identity) and current master policy outside any write lock.
    const current = await grievances.getGrievanceForWorkflow(policyCaller, grievanceId)
    const policy = current.categoryId ? await policies.getCategoryById(current.categoryId) : null
    const department = policy ? await policies.getDepartmentById(policy.responsibleDepartmentId) : null
    const jurisdictionKnown = Boolean(
      department &&
        current.location &&
        isJurisdictionCompatible(department, current.location),
    )

    const confidence =
      typeof run.checkpoint.confidence === 'number' || run.checkpoint.confidence === null
        ? run.checkpoint.confidence
        : null
    const conflictingEvidence = Boolean(run.checkpoint.conflictingEvidence)

    const decision = evaluatePolicyGate({
      policy,
      confidence,
      conflictingEvidence,
      jurisdictionKnown,
    })

    const assessKey = deriveStepKey(run.runId, 'assess_and_gate')
    const assessExecKey = deriveStepKey(run.runId, 'exec_assess_and_gate')
    const orderCaller = makeSystemCaller(run, 'create_work_order')
    const routingOrderKey = deriveStepKey(run.runId, 'routing_work_order')
    const dispatchExecKey = deriveStepKey(run.runId, 'exec_routing_work_order')

    // Already routed to HUMAN_REVIEW or awaiting policy gate -> handle safely.
    if (decision.targetStatus === 'HUMAN_REVIEW') {
      const reason = decision.reason ?? 'UNKNOWN_POLICY'
      const policyVersion = policy?.policyVersion ?? current.policyVersion ?? null
      runSpan?.recordPolicyGate({
        targetStatus: 'HUMAN_REVIEW',
        reason,
        policyVersion,
        sensitive: policy?.sensitive,
        identityHiding: policy?.identityHiding,
        autoResolutionAllowed: policy?.autoResolutionAllowed,
        decisionSummary: `Policy gate routed case to HUMAN_REVIEW (${reason})`,
      })
      if (['SUBMITTED', 'ASSESSING', 'REOPENED'].includes(current.status)) {
        await grievances.assessAndGate(policyCaller, {
          grievanceId,
          expectedVersion: current.version,
          idempotencyKey: assessKey,
          categoryId: current.categoryId,
          confidence,
          summary: current.summary ?? current.description.slice(0, 140),
          conflictingEvidence,
        })
      } else if (current.status === 'ASSIGNED') {
        // Policy flipped to HUMAN_REVIEW after ASSIGNED committed and before crash retry.
        await grievances.routeFailedActionToReview(policyCaller, grievanceId, {
          expectedVersion: current.version,
          idempotencyKey: deriveStepKey(run.runId, 'policy_change_review'),
          reason,
          summary: `Policy requires human review (${reason}) before routing dispatch`,
        })
      }
      const at = now().toISOString()
      const fenced = await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: 'REVIEW',
          ...traceIdPatch,
          policyVersion,
          checkpoint: {
            ...run.checkpoint,
            policyVersion,
            outcome: 'HUMAN_REVIEW',
          },
          leaseOwner: null,
          leaseExpiresAt: null,
          finishedAt: at,
          updatedAt: at,
        })
        if (!updated) return false
        await tx.recordToolExecution({
          executionId: randomUUID(),
          runId: run.runId,
          tool: 'assess_and_gate',
          arguments: { grievanceId, categoryId: current.categoryId },
          result: { targetStatus: 'HUMAN_REVIEW', reason, policyVersion },
          outcome: 'REVIEW',
          idempotencyKey: assessExecKey,
          at,
        })
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_policy_review'),
          runId: run.runId,
          step: 'POLICY',
          state: 'REVIEW',
          reason,
          metadata: { policyVersion },
          at,
        })
        return true
      })
      if (!fenced) return { status: 'IDLE' }
      return { status: 'REVIEW', runId: run.runId, grievanceId, reason, policyVersion }
    }

    // Eligible routine assignment: recheck current policy and persist ASSIGNED via T06.
    const activePolicy = policy!
    const activeDepartment = department!
    const resumedAssigned = current.status === 'ASSIGNED'
    let grievanceAfterAssess = resumedAssigned
      ? {
          version: current.version,
          departmentId: current.departmentId,
          policyVersion: current.policyVersion ?? activePolicy.policyVersion,
        }
      : null

    if (!grievanceAfterAssess) {
      if (!['SUBMITTED', 'ASSESSING', 'REOPENED'].includes(current.status)) {
        // Crash recovery after failed dispatch already moved the grievance to HUMAN_REVIEW.
        const existingOrder =
          current.status === 'HUMAN_REVIEW'
            ? await grievances.getWorkOrderForWorkflow(orderCaller, routingOrderKey)
            : null
        const at = now().toISOString()
        if (existingOrder && (existingOrder.status !== 'COMPLETED' || !existingOrder.receipt)) {
          const fenced = await runs.withTransaction(async tx => {
            const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
              state: 'REVIEW',
              policyVersion: current.policyVersion ?? activePolicy.policyVersion,
              checkpoint: {
                ...run.checkpoint,
                policyVersion: current.policyVersion ?? activePolicy.policyVersion,
                departmentId: current.departmentId ?? activeDepartment.departmentId,
                workOrderId: existingOrder.workOrderId,
                receiptId: null,
                outcome: 'FAILED_DISPATCH',
              },
              lastErrorCode: 'FAILED_ACTION',
              leaseOwner: null,
              leaseExpiresAt: null,
              finishedAt: at,
              updatedAt: at,
            })
            if (!updated) return false
            await tx.recordToolExecution({
              executionId: randomUUID(),
              runId: run.runId,
              tool: 'create_work_order',
              arguments: { grievanceId, action: 'ROUTING', idempotencyKey: routingOrderKey },
              result: { workOrderId: existingOrder.workOrderId, status: existingOrder.status, receiptId: null },
              outcome: 'FAILED',
              idempotencyKey: dispatchExecKey,
              at,
            })
            await tx.appendRunEvent({
              eventId: deriveStepKey(run.runId, 'event_execution_failed'),
              runId: run.runId,
              step: 'EXECUTION',
              state: 'FAILED',
              reason: 'FAILED_ACTION',
              metadata: { workOrderId: existingOrder.workOrderId, status: existingOrder.status, recovered: true },
              at,
            })
            return true
          })
          if (!fenced) return { status: 'IDLE' }
          return {
            status: 'REVIEW',
            runId: run.runId,
            grievanceId,
            reason: 'FAILED_ACTION',
            policyVersion: current.policyVersion ?? activePolicy.policyVersion,
          }
        }
        const fenced = await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'REVIEW',
            policyVersion: current.policyVersion ?? activePolicy.policyVersion,
            leaseOwner: null,
            leaseExpiresAt: null,
            finishedAt: at,
            updatedAt: at,
          })
          return Boolean(updated)
        })
        if (!fenced) return { status: 'IDLE' }
        return {
          status: 'REVIEW',
          runId: run.runId,
          grievanceId,
          reason: 'CONFLICTING_EVIDENCE',
          policyVersion: current.policyVersion ?? activePolicy.policyVersion,
        }
      }
      const assessed = await grievances.assessAndGate(policyCaller, {
        grievanceId,
        expectedVersion: current.version,
        idempotencyKey: assessKey,
        categoryId: activePolicy.categoryId,
        confidence,
        summary: current.summary ?? current.description.slice(0, 140),
        conflictingEvidence,
      })
      if (assessed.status !== 'ASSIGNED') {
        const latest = await grievances.getGrievanceForWorkflow(policyCaller, grievanceId)
        const latestPolicy = latest.categoryId ? await policies.getCategoryById(latest.categoryId) : null
        const latestDept = latestPolicy ? await policies.getDepartmentById(latestPolicy.responsibleDepartmentId) : null
        const latestJurisdictionKnown = Boolean(
          latestDept && latest.location && isJurisdictionCompatible(latestDept, latest.location),
        )
        const latestDecision = evaluatePolicyGate({
          policy: latestPolicy,
          confidence,
          conflictingEvidence,
          jurisdictionKnown: latestJurisdictionKnown,
        })
        const resolvedReason: ReviewReason = latestDecision.reason ?? 'UNKNOWN_POLICY'
        const resolvedPolicyVersion = latest.policyVersion ?? latestPolicy?.policyVersion ?? activePolicy.policyVersion
        const at = now().toISOString()
        const fenced = await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
            state: 'REVIEW',
            policyVersion: resolvedPolicyVersion,
            checkpoint: { ...run.checkpoint, policyVersion: resolvedPolicyVersion, outcome: 'HUMAN_REVIEW' },
            leaseOwner: null,
            leaseExpiresAt: null,
            finishedAt: at,
            updatedAt: at,
          })
          if (!updated) return false
          await tx.recordToolExecution({
            executionId: randomUUID(),
            runId: run.runId,
            tool: 'assess_and_gate',
            arguments: { grievanceId, categoryId: latest.categoryId },
            result: { targetStatus: 'HUMAN_REVIEW', reason: resolvedReason, policyVersion: resolvedPolicyVersion },
            outcome: 'REVIEW',
            idempotencyKey: assessExecKey,
            at,
          })
          await tx.appendRunEvent({
            eventId: deriveStepKey(run.runId, 'event_policy_review'),
            runId: run.runId,
            step: 'POLICY',
            state: 'REVIEW',
            reason: resolvedReason,
            metadata: { policyVersion: resolvedPolicyVersion },
            at,
          })
          return true
        })
        if (!fenced) return { status: 'IDLE' }
        return {
          status: 'REVIEW',
          runId: run.runId,
          grievanceId,
          reason: resolvedReason,
          policyVersion: resolvedPolicyVersion,
        }
      }
      grievanceAfterAssess = {
        version: assessed.version,
        departmentId: assessed.departmentId,
        policyVersion: activePolicy.policyVersion,
      }
    }

    // Always record the POLICY event and assess_and_gate execution idempotently so
    // crash recovery after assessAndGate commits never leaves an audit gap.
    const policyAt = now().toISOString()
    const recordedPolicyVersion = grievanceAfterAssess.policyVersion
    const recordedDepartmentId = grievanceAfterAssess.departmentId ?? activeDepartment.departmentId
    const stillLeased = await runs.withTransaction(async tx => {
      const held = await tx.getRunForUpdate(run.runId)
      if (!held || held.state !== 'RUNNING' || held.leaseOwner !== leaseOwner) return false
      await tx.recordToolExecution({
        executionId: randomUUID(),
        runId: run.runId,
        tool: 'assess_and_gate',
        arguments: { grievanceId, categoryId: activePolicy.categoryId },
        result: { targetStatus: 'ASSIGNED', departmentId: recordedDepartmentId, policyVersion: recordedPolicyVersion },
        outcome: 'SUCCEEDED',
        idempotencyKey: assessExecKey,
        at: policyAt,
      })
      await tx.appendRunEvent({
        eventId: deriveStepKey(run.runId, 'event_policy_assigned'),
        runId: run.runId,
        step: 'POLICY',
        state: 'SUCCEEDED',
        reason: null,
        metadata: {
          policyVersion: recordedPolicyVersion,
          departmentId: recordedDepartmentId,
          ...(resumedAssigned ? { recovered: true } : {}),
        },
        at: policyAt,
      })
      return true
    })
    if (!stillLeased) return { status: 'IDLE' }
    runSpan?.recordPolicyGate({
      targetStatus: 'ASSIGNED',
      policyVersion: recordedPolicyVersion,
      sensitive: activePolicy.sensitive,
      identityHiding: activePolicy.identityHiding,
      autoResolutionAllowed: activePolicy.autoResolutionAllowed,
      decisionSummary: `Policy gate approved assignment to ${recordedDepartmentId}${resumedAssigned ? ' (recovered)' : ''}`,
    })
    runSpan?.recordToolCall({
      tool: 'assess_and_gate',
      outcome: 'SUCCEEDED',
      departmentId: recordedDepartmentId,
    })

    // Dispatch exactly one idempotent simulated ROUTING work order (NO transaction held across adapter call).
    const order = await grievances.createWorkOrder(orderCaller, grievanceId, {
      action: 'ROUTING',
      expectedVersion: grievanceAfterAssess.version,
      idempotencyKey: routingOrderKey,
    })

    const doneAt = now().toISOString()

    // Failed dispatch: NO success receipt, safely route grievance to HUMAN_REVIEW (FAILED_ACTION).
    if (order.status !== 'COMPLETED' || !order.receipt) {
      runSpan?.recordToolCall({
        tool: 'create_work_order',
        outcome: 'FAILED',
        workOrderId: order.workOrderId,
        departmentId: activeDepartment.departmentId,
        errorCode: 'FAILED_ACTION',
        decisionSummary: `Simulated routing work order ended with status ${order.status}`,
      })
      const latest = await grievances.getGrievanceForWorkflow(orderCaller, grievanceId)
      if (latest.status !== 'HUMAN_REVIEW' && latest.status !== 'CLOSED') {
        await grievances.routeFailedActionToReview(orderCaller, grievanceId, {
          expectedVersion: latest.version,
          idempotencyKey: deriveStepKey(run.runId, 'failed_dispatch_review'),
          summary: `Simulated routing dispatch ended with status ${order.status}`,
        })
      }
      const fenced = await runs.withTransaction(async tx => {
        const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
          state: 'REVIEW',
          ...traceIdPatch,
          policyVersion: activePolicy.policyVersion,
          checkpoint: {
            ...run.checkpoint,
            policyVersion: activePolicy.policyVersion,
            departmentId: activeDepartment.departmentId,
            workOrderId: order.workOrderId,
            receiptId: null,
            outcome: 'FAILED_DISPATCH',
          },
          lastErrorCode: 'FAILED_ACTION',
          leaseOwner: null,
          leaseExpiresAt: null,
          finishedAt: doneAt,
          updatedAt: doneAt,
        })
        if (!updated) return false
        await tx.recordToolExecution({
          executionId: randomUUID(),
          runId: run.runId,
          tool: 'create_work_order',
          arguments: { grievanceId, action: 'ROUTING', idempotencyKey: routingOrderKey },
          result: { workOrderId: order.workOrderId, status: order.status, receiptId: null },
          outcome: 'FAILED',
          idempotencyKey: dispatchExecKey,
          at: doneAt,
        })
        await tx.appendRunEvent({
          eventId: deriveStepKey(run.runId, 'event_execution_failed'),
          runId: run.runId,
          step: 'EXECUTION',
          state: 'FAILED',
          reason: 'FAILED_ACTION',
          metadata: { workOrderId: order.workOrderId, status: order.status },
          at: doneAt,
        })
        return true
      })
      if (!fenced) return { status: 'IDLE' }
      return {
        status: 'REVIEW',
        runId: run.runId,
        grievanceId,
        reason: 'FAILED_ACTION',
        policyVersion: activePolicy.policyVersion,
      }
    }

    // Completed simulated routing assignment with verified receipt — stop before T07/T08b.
    runSpan?.recordToolCall({
      tool: 'create_work_order',
      outcome: 'SUCCEEDED',
      workOrderId: order.workOrderId,
      receiptId: order.receipt.receiptId,
      departmentId: activeDepartment.departmentId,
      decisionSummary: `Simulated routing work order completed for ${activeDepartment.departmentId}`,
    })
    const fenced = await runs.withTransaction(async tx => {
      const updated = await tx.updateRunIfLeased(run.runId, leaseOwner, {
        state: 'SUCCEEDED',
        ...traceIdPatch,
        policyVersion: activePolicy.policyVersion,
        checkpoint: {
          ...run.checkpoint,
          policyVersion: activePolicy.policyVersion,
          departmentId: activeDepartment.departmentId,
          workOrderId: order.workOrderId,
          receiptId: order.receipt!.receiptId,
          outcome: 'ASSIGNED',
        },
        lastErrorCode: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        finishedAt: doneAt,
        updatedAt: doneAt,
      })
      if (!updated) return false
      await tx.recordToolExecution({
        executionId: randomUUID(),
        runId: run.runId,
        tool: 'create_work_order',
        arguments: { grievanceId, action: 'ROUTING', idempotencyKey: routingOrderKey },
        result: {
          workOrderId: order.workOrderId,
          status: order.status,
          receiptId: order.receipt!.receiptId,
          simulated: true,
        },
        outcome: 'SUCCEEDED',
        idempotencyKey: dispatchExecKey,
        at: doneAt,
      })
      await tx.appendRunEvent({
        eventId: deriveStepKey(run.runId, 'event_execution_succeeded'),
        runId: run.runId,
        step: 'EXECUTION',
        state: 'SUCCEEDED',
        reason: null,
        evidenceIds: [order.receipt!.receiptId],
        metadata: {
          workOrderId: order.workOrderId,
          departmentId: activeDepartment.departmentId,
          policyVersion: activePolicy.policyVersion,
          simulated: true,
        },
        at: doneAt,
      })
      return true
    })
    if (!fenced) return { status: 'IDLE' }

    return {
      status: 'ASSIGNED',
      runId: run.runId,
      grievanceId,
      departmentId: activeDepartment.departmentId,
      policyVersion: activePolicy.policyVersion,
      workOrderId: order.workOrderId,
      receiptId: order.receipt.receiptId,
    }
  }

  return {
    async processNext(): Promise<AssignmentRunOutcome> {
      const nowIso = now().toISOString()
      await runs.reapExhaustedRuns(nowIso)
      const claimed = await runs.claimNextRun({
        leaseOwner,
        leaseDurationMs,
        nowIso,
      })
      if (!claimed) return { status: 'IDLE' }

      const endSpan = tracing?.startAssignmentRun({
        requestId: claimed.requestId,
        runId: claimed.runId,
        grievanceId: claimed.grievanceId,
      })
      try {
        const result = await processClaimedRun(claimed, endSpan)
        if (result.status === 'IDLE') {
          endSpan?.({ outcome: 'STALE_LEASE', decisionSummary: 'Run lease lost before commit' })
        } else if (result.status === 'ASSIGNED') {
          endSpan?.({
            outcome: 'ASSIGNED',
            policyVersion: result.policyVersion,
            decisionSummary: `Assigned grievance to ${result.departmentId} with simulated receipt`,
          })
        } else if (result.status === 'REVIEW') {
          endSpan?.({
            outcome: 'REVIEW',
            policyVersion: result.policyVersion,
            reason: result.reason,
            decisionSummary: `Routed grievance to HUMAN_REVIEW (${result.reason})`,
          })
        } else if (result.status === 'FAILED') {
          endSpan?.({
            outcome: 'FAILED',
            reason: 'UNKNOWN_POLICY',
            decisionSummary: `Assignment run failed (${result.errorCode})`,
          })
        } else {
          endSpan?.({
            outcome: 'RETRY',
            reason: 'FAILED_ACTION',
            decisionSummary: `Assignment run scheduled for retry (${result.errorCode})`,
          })
        }
        return result
      } catch (error) {
        const at = now().toISOString()
        const code =
          error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : 'INTERNAL'
        const exhausted = claimed.attempts >= claimed.maxAttempts
        endSpan?.recordRecovery({
          attempt: claimed.attempts,
          maxAttempts: claimed.maxAttempts,
          nextState: exhausted ? 'FAILED' : 'RETRY',
          errorCode: code,
          recovered: false,
          decisionSummary: exhausted
            ? `Assignment exhausted ${claimed.maxAttempts} attempt(s) (${code})`
            : `Assignment scheduled for retry ${claimed.attempts}/${claimed.maxAttempts} (${code})`,
        })
        const fenced = await runs.withTransaction(async tx => {
          const updated = await tx.updateRunIfLeased(claimed.runId, leaseOwner, {
            state: exhausted ? 'FAILED' : 'RETRY',
            ...(endSpan?.traceId ? { traceId: endSpan.traceId } : {}),
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: code,
            nextAttemptAt: new Date(now().getTime() + retryDelayMs).toISOString(),
            ...(exhausted ? { finishedAt: at } : {}),
            updatedAt: at,
          })
          if (!updated) return false
          await tx.appendRunEvent({
            eventId: deriveStepKey(claimed.runId, `event_execution_attempt_${claimed.attempts}`),
            runId: claimed.runId,
            step: 'EXECUTION',
            state: exhausted ? 'FAILED' : 'RETRY',
            reason: 'FAILED_ACTION',
            metadata: { errorCode: code, attempt: claimed.attempts },
            at,
          })
          return true
        })
        if (!fenced) {
          endSpan?.({ outcome: 'STALE_LEASE' })
          return { status: 'IDLE' }
        }
        endSpan?.({ outcome: exhausted ? 'FAILED' : 'RETRY', reason: 'FAILED_ACTION' })
        return {
          status: exhausted ? 'FAILED' : 'RETRY',
          runId: claimed.runId,
          grievanceId: claimed.grievanceId ?? '',
          errorCode: code,
        }
      }
    },
  }
}

export type AssignmentOrchestrator = ReturnType<typeof createAssignmentOrchestrator>
