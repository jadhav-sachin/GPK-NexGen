import { z } from 'zod'
import type { SimulatedDispatchAdapter, WorkOrder } from '../../modules/dispatch/index.js'
import type { GrievanceService, SystemCaller } from '../../modules/grievances/index.js'
import type { HistorySearchResult, HistoryService } from '../../modules/history/index.js'
import {
  isJurisdictionCompatible,
  type PolicyRepository,
  type ReviewReason,
} from '../../modules/policy/index.js'
import type { ToolOutcome } from './types.js'

export const searchHistoricalEvidenceArgsSchema = z.object({
  query: z.string().min(1).max(2000),
  categoryId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(10).default(5),
})

export const lookupDepartmentPolicyArgsSchema = z.object({
  categoryId: z.string().min(1),
  locality: z.string().min(1).nullable().optional(),
})

export const dispatchMockWorkOrderArgsSchema = z.object({
  grievanceId: z.string().uuid(),
  action: z.enum(['ROUTING', 'RESOLUTION', 'ESCALATION']),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().min(1),
})

export const routeToHumanReviewArgsSchema = z.object({
  grievanceId: z.string().uuid(),
  reason: z.enum([
    'IDENTITY_HIDING',
    'CONFLICTING_EVIDENCE',
    'UNKNOWN_POLICY',
    'SENSITIVE',
    'UNCERTAIN',
    'UNKNOWN_JURISDICTION',
    'FAILED_ACTION',
    'DISPUTE',
  ]),
  expectedVersion: z.number().int().positive(),
  summary: z.string().min(1).max(1000),
  idempotencyKey: z.string().min(1),
})

export const resolveRoutineGrievanceArgsSchema = z.object({
  grievanceId: z.string().uuid(),
  workOrderId: z.string().uuid(),
  resolution: z.string().min(1).max(1000),
  evidence: z.string().min(1).max(2000),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().min(1),
})

export type ToolRegistryDeps = {
  readonly history: HistoryService
  readonly policies: PolicyRepository
  readonly grievances: GrievanceService
  readonly dispatchAdapter: SimulatedDispatchAdapter
}

export type ToolExecutionResult<T extends Record<string, unknown> = Record<string, unknown>> = {
  readonly outcome: ToolOutcome
  readonly result: T
}

export type ValidatedToolRegistry = ReturnType<typeof createValidatedToolRegistry>

/**
 * Validated, bounded tool registry for T08b workflow execution.
 * Every tool validates arguments with Zod, enforces current policy/authorization,
 * and never executes unrestricted SQL or real external placeholder dispatches.
 */
export function createValidatedToolRegistry(deps: ToolRegistryDeps) {
  const { history, policies, grievances } = deps

  return {
    async searchHistoricalEvidence(
      rawArgs: unknown,
    ): Promise<
      ToolExecutionResult<{
        retrieval: string
        fallbackReason: string | null
        evidenceIds: string[]
        totalMatches: number
      }>
    > {
      const parsed = searchHistoricalEvidenceArgsSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          outcome: 'DENIED',
          result: {
            retrieval: 'KEYWORD',
            fallbackReason: 'INVALID_ARGUMENTS',
            evidenceIds: [],
            totalMatches: 0,
          },
        }
      }

      const searchResult: HistorySearchResult = await history.search({
        query: parsed.data.query,
        categoryId: parsed.data.categoryId,
        limit: parsed.data.limit,
      })

      return {
        outcome: 'SUCCEEDED',
        result: {
          retrieval: searchResult.items[0]?.retrieval ?? 'KEYWORD',
          fallbackReason: searchResult.fallbackReason ?? null,
          evidenceIds: searchResult.items.map(m => m.sourceId),
          totalMatches: searchResult.items.length,
        },
      }
    },

    async lookupDepartmentPolicy(
      rawArgs: unknown,
    ): Promise<
      ToolExecutionResult<{
        found: boolean
        departmentId: string | null
        defaultAssignee: string | null
        policyVersion: string | null
        autoResolutionAllowed: boolean
        sensitive: boolean
        jurisdictionCompatible: boolean
      }>
    > {
      const parsed = lookupDepartmentPolicyArgsSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          outcome: 'DENIED',
          result: {
            found: false,
            departmentId: null,
            defaultAssignee: null,
            policyVersion: null,
            autoResolutionAllowed: false,
            sensitive: false,
            jurisdictionCompatible: false,
          },
        }
      }

      const category = await policies.getCategoryById(parsed.data.categoryId)
      if (!category) {
        return {
          outcome: 'REVIEW',
          result: {
            found: false,
            departmentId: null,
            defaultAssignee: null,
            policyVersion: null,
            autoResolutionAllowed: false,
            sensitive: false,
            jurisdictionCompatible: false,
          },
        }
      }

      const department = await policies.getDepartmentById(category.responsibleDepartmentId)
      if (!department) {
        return {
          outcome: 'REVIEW',
          result: {
            found: false,
            departmentId: category.responsibleDepartmentId,
            defaultAssignee: null,
            policyVersion: category.policyVersion,
            autoResolutionAllowed: false,
            sensitive: category.sensitive,
            jurisdictionCompatible: false,
          },
        }
      }

      const compatible = isJurisdictionCompatible(
        department,
        parsed.data.locality ?? null,
      )

      return {
        outcome: compatible ? 'SUCCEEDED' : 'REVIEW',
        result: {
          found: true,
          departmentId: department.departmentId,
          defaultAssignee: category.defaultAssignee,
          policyVersion: category.policyVersion,
          autoResolutionAllowed: category.autoResolutionAllowed,
          sensitive: category.sensitive,
          jurisdictionCompatible: compatible,
        },
      }
    },

    async dispatchMockWorkOrder(
      caller: SystemCaller,
      rawArgs: unknown,
    ): Promise<
      ToolExecutionResult<{
        workOrderId: string | null
        receiptId: string | null
        status: string
        failureReason: string | null
      }>
    > {
      const parsed = dispatchMockWorkOrderArgsSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          outcome: 'DENIED',
          result: {
            workOrderId: null,
            receiptId: null,
            status: 'DENIED',
            failureReason: 'INVALID_ARGUMENTS',
          },
        }
      }

      const order: WorkOrder = await grievances.createWorkOrder(
        caller,
        parsed.data.grievanceId,
        {
          action: parsed.data.action,
          expectedVersion: parsed.data.expectedVersion,
          idempotencyKey: parsed.data.idempotencyKey,
        },
      )

      if (order.status === 'FAILED') {
        return {
          outcome: 'FAILED',
          result: {
            workOrderId: order.workOrderId,
            receiptId: null,
            status: order.status,
            failureReason: 'DISPATCH_FAILED',
          },
        }
      }

      return {
        outcome: 'SUCCEEDED',
        result: {
          workOrderId: order.workOrderId,
          receiptId: order.receipt?.receiptId ?? null,
          status: order.status,
          failureReason: null,
        },
      }
    },

    async routeToHumanReview(
      caller: SystemCaller,
      rawArgs: unknown,
    ): Promise<ToolExecutionResult<{ status: string; reason: ReviewReason }>> {
      const parsed = routeToHumanReviewArgsSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          outcome: 'DENIED',
          result: {
            status: 'DENIED',
            reason: 'FAILED_ACTION',
          },
        }
      }

      const updated = await grievances.routeFailedActionToReview(
        caller,
        parsed.data.grievanceId,
        {
          reason: parsed.data.reason,
          expectedVersion: parsed.data.expectedVersion,
          summary: parsed.data.summary,
          idempotencyKey: parsed.data.idempotencyKey,
        },
      )

      return {
        outcome: 'REVIEW',
        result: {
          status: updated.status,
          reason: parsed.data.reason,
        },
      }
    },

    async resolveRoutineGrievance(
      caller: SystemCaller,
      rawArgs: unknown,
    ): Promise<
      ToolExecutionResult<{
        status: string
        resolutionVersion: number | null
        workOrderId: string
      }>
    > {
      const parsed = resolveRoutineGrievanceArgsSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          outcome: 'DENIED',
          result: {
            status: 'DENIED',
            resolutionVersion: null,
            workOrderId: '',
          },
        }
      }

      const current = await grievances.getGrievanceForWorkflow(caller, parsed.data.grievanceId)
      let expectedVersion = current ? current.version : parsed.data.expectedVersion
      if (current && current.status === 'ASSIGNED') {
        const progressed = await grievances.startProgress(caller, parsed.data.grievanceId, {
          expectedVersion: current.version,
          idempotencyKey: `${parsed.data.idempotencyKey}:start_progress`,
        })
        expectedVersion = progressed.version
      }

      const resolved = await grievances.resolveGrievance(caller, parsed.data.grievanceId, {
        evidence: parsed.data.evidence,
        resolution: parsed.data.resolution,
        expectedVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        workOrderId: parsed.data.workOrderId,
      })

      return {
        outcome: 'SUCCEEDED',
        result: {
          status: resolved.status,
          resolutionVersion: resolved.resolutionVersion ?? null,
          workOrderId: parsed.data.workOrderId,
        },
      }
    },
  }
}
