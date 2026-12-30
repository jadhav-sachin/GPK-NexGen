import type { z } from 'zod'
import { runState, step } from '@nivaran/contracts'
import type { ReviewReason } from '../../modules/policy/index.js'

export type RunStep = z.infer<typeof step>
export type RunState = z.infer<typeof runState>
export type RunWorkflow = 'ASSIGNMENT'
export type ToolOutcome = 'SUCCEEDED' | 'DENIED' | 'FAILED' | 'REVIEW'

export type AssignmentCheckpoint = {
  readonly confidence?: number | null
  readonly conflictingEvidence?: boolean
  readonly policyVersion?: string | null
  readonly departmentId?: string | null
  readonly workOrderId?: string | null
  readonly receiptId?: string | null
  readonly outcome?: 'ASSIGNED' | 'HUMAN_REVIEW' | 'FAILED_DISPATCH'
}

export type StoredAgentRun = {
  readonly runId: string
  readonly grievanceId: string | null
  readonly conversationId: string | null
  readonly workflow: RunWorkflow
  readonly state: RunState
  readonly checkpoint: AssignmentCheckpoint
  readonly traceId: string | null
  readonly requestId: string
  readonly policyVersion: string | null
  readonly idempotencyKey: string
  readonly attempts: number
  readonly maxAttempts: number
  readonly leaseOwner: string | null
  readonly leaseExpiresAt: string | null
  readonly nextAttemptAt: string
  readonly lastErrorCode: string | null
  readonly startedAt: string
  readonly finishedAt: string | null
  readonly updatedAt: string
}

export type StoredRunEvent = {
  readonly eventId: string
  readonly runId: string
  readonly sequence: number
  readonly step: RunStep
  readonly state: RunState
  readonly reason: ReviewReason | null
  readonly evidenceIds: readonly string[]
  readonly metadata: Readonly<Record<string, unknown>>
  readonly createdAt: string
}

export type StoredToolExecution = {
  readonly executionId: string
  readonly runId: string
  readonly tool: string
  readonly arguments: Readonly<Record<string, unknown>>
  readonly result: Readonly<Record<string, unknown>>
  readonly outcome: ToolOutcome
  readonly idempotencyKey: string
  readonly createdAt: string
}

export type CreateRunRecord = {
  readonly runId: string
  readonly grievanceId: string | null
  readonly conversationId: string | null
  readonly workflow: RunWorkflow
  readonly state: RunState
  readonly checkpoint?: AssignmentCheckpoint
  readonly traceId: string | null
  readonly requestId: string
  readonly policyVersion: string | null
  readonly idempotencyKey: string
  readonly maxAttempts?: number
  readonly at: string
}

export type AppendRunEventInput = {
  readonly eventId: string
  readonly runId: string
  readonly step: RunStep
  readonly state: RunState
  readonly reason: ReviewReason | null
  readonly evidenceIds?: readonly string[]
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly at: string
}

export type RecordToolExecutionInput = {
  readonly executionId: string
  readonly runId: string
  readonly tool: string
  readonly arguments: Readonly<Record<string, unknown>>
  readonly result: Readonly<Record<string, unknown>>
  readonly outcome: ToolOutcome
  readonly idempotencyKey: string
  readonly at: string
}

export type UpdateRunPatch = {
  readonly state?: RunState
  readonly checkpoint?: AssignmentCheckpoint
  readonly traceId?: string | null
  readonly policyVersion?: string | null
  readonly leaseOwner?: string | null
  readonly leaseExpiresAt?: string | null
  readonly nextAttemptAt?: string
  readonly lastErrorCode?: string | null
  readonly finishedAt?: string | null
  readonly updatedAt: string
}

export interface RunTx {
  getRunForUpdate(runId: string): Promise<StoredAgentRun | null>
  getRunByIdempotencyKey(idempotencyKey: string): Promise<StoredAgentRun | null>
  insertRun(record: CreateRunRecord): Promise<StoredAgentRun>
  updateRun(runId: string, patch: UpdateRunPatch): Promise<StoredAgentRun | null>
  /** Fenced update that succeeds only while the caller still holds the active RUNNING lease. */
  updateRunIfLeased(
    runId: string,
    expectedLeaseOwner: string,
    patch: UpdateRunPatch,
  ): Promise<StoredAgentRun | null>
  nextEventSequence(runId: string): Promise<number>
  appendRunEvent(event: AppendRunEventInput): Promise<StoredRunEvent>
  recordToolExecution(entry: RecordToolExecutionInput): Promise<StoredToolExecution>
}

export interface RunStore {
  withTransaction<T>(fn: (tx: RunTx) => Promise<T>): Promise<T>
  claimNextRun(params: {
    readonly leaseOwner: string
    readonly leaseDurationMs: number
    readonly nowIso: string
  }): Promise<StoredAgentRun | null>
  /** Transitions expired-lease RUNNING runs that exhausted maxAttempts to FAILED so they never stay stuck. */
  reapExhaustedRuns(nowIso: string): Promise<StoredAgentRun[]>
  getRun(runId: string): Promise<StoredAgentRun | null>
  listRuns?(filter: {
    readonly cursor?: { readonly at: string; readonly id: string } | null
    readonly limit: number
  }): Promise<{ readonly items: StoredAgentRun[]; readonly nextCursor: string | null }>
  listRunsByDepartment?(filter: {
    readonly departmentId: string
    readonly cursor?: { readonly at: string; readonly id: string } | null
    readonly limit: number
  }): Promise<{ readonly items: StoredAgentRun[]; readonly nextCursor: string | null }>
  listRunEvents(runId: string): Promise<StoredRunEvent[]>
  listToolExecutions(runId: string): Promise<StoredToolExecution[]>
}
