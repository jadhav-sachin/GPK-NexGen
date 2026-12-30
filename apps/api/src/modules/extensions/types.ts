import type {
  DepartmentTask,
  DepartmentTaskTransfer,
  EscalationEvent,
  EscalationLevel,
  EscalationState,
  EscalationTrigger,
  TaskStatus,
  WorkOrderHistoryItem,
} from '@nivaran/contracts'
import type {
  GrievancePriority,
  GrievanceStatus,
  NotificationKey,
  StoredGrievance,
  StoredWorkOrder,
} from '../grievances/index.js'

export type ExtensionIdempotencyRecord = {
  readonly scope: string
  readonly callerId: string
  readonly idempotencyKey: string
  readonly requestHash: string
  readonly statusCode: number
  readonly responseBody: unknown
}
import type { ReviewReason } from '../policy/index.js'

export type StoredDepartmentTask = DepartmentTask & {
  readonly transfers: readonly StoredTaskTransfer[]
}

export type StoredTaskTransfer = DepartmentTaskTransfer & {
  readonly progressHash: string
}

export type StoredEscalationRecord = {
  readonly grievanceId: string
  readonly currentLevel: EscalationLevel
  readonly currentOwnerRole: EscalationLevel
  readonly currentOwnerLabel: string
  readonly currentOwnerUserId?: string | null
  readonly nextDeadlineAt: string | null
  readonly disputeReopenCount: number
  readonly requiresHumanIntervention: boolean
  readonly humanInterventionReason: string | null
  readonly version: number
  readonly updatedAt: string
}

export type StoredEscalationEvent = EscalationEvent & {
  readonly dedupeKey: string
}

export type ExtensionTx = {
  getGrievance(grievanceId: string): Promise<StoredGrievance | null>
  getGrievanceForUpdate(grievanceId: string): Promise<StoredGrievance | null>
  getLiveEscalationHours?(grievanceId: string): Promise<{ supervisorHours: number; seniorHours: number } | null>
  getIdempotency(scope: string, callerId: string, idempotencyKey: string): Promise<ExtensionIdempotencyRecord | null>
  saveIdempotency(record: ExtensionIdempotencyRecord): Promise<void>

  // X03 Tasks
  listTasksByGrievance(grievanceId: string): Promise<StoredDepartmentTask[]>
  getTaskForUpdate(taskId: string): Promise<StoredDepartmentTask | null>
  insertTask(task: {
    readonly taskId: string
    readonly grievanceId: string
    readonly title: string
    readonly departmentId: string
    readonly owner: string | null
    readonly dueAt: string | null
    readonly status: TaskStatus
    readonly required: boolean
    readonly dependsOnTaskIds: readonly string[]
    readonly at: string
  }): Promise<StoredDepartmentTask>
  updateTaskVersioned(
    taskId: string,
    expectedVersion: number,
    patch: {
      readonly status?: TaskStatus
      readonly departmentId?: string
      readonly owner?: string | null
      readonly progressNote?: string | null
      readonly loopDetected?: boolean
      readonly loopSeniorAlerted?: boolean
      readonly updatedAt: string
    },
  ): Promise<StoredDepartmentTask | null>
  insertTaskTransfer(transfer: StoredTaskTransfer): Promise<void>
  hasOpenRequiredTasks(grievanceId: string): Promise<boolean>

  // X07 Escalations
  getEscalationForUpdate(grievanceId: string): Promise<StoredEscalationRecord | null>
  upsertEscalation(record: StoredEscalationRecord): Promise<StoredEscalationRecord>
  listEscalationEvents(grievanceId: string): Promise<StoredEscalationEvent[]>
  insertEscalationEventIfNew(event: StoredEscalationEvent): Promise<{ created: boolean; event: StoredEscalationEvent }>
  listDueEscalations(nowIso: string, limit: number): Promise<StoredEscalationRecord[]>

  // Shared operational records
  listWorkOrdersByGrievance(grievanceId: string): Promise<WorkOrderHistoryItem[]>
  insertEscalationWorkOrder(input: {
    readonly workOrderId: string
    readonly grievanceId: string
    readonly dispatchChannel: string
    readonly idempotencyKey: string
    readonly at: string
  }): Promise<StoredWorkOrder>
  updateWorkOrderStatus(input: {
    readonly workOrderId: string
    readonly status: 'COMPLETED' | 'FAILED'
    readonly receipt: { receiptId: string; outcome: string; at: string } | null
    readonly at: string
  }): Promise<StoredWorkOrder | null>
  insertGrievanceEvent(input: {
    readonly eventId: string
    readonly grievanceId: string
    readonly actorKind: 'system' | 'human'
    readonly actorId: string
    readonly previous: GrievanceStatus | null
    readonly status: GrievanceStatus
    readonly reason: string | null
    readonly at: string
  }): Promise<void>
  insertNotificationIfNew(input: {
    readonly notificationId: string
    readonly citizenId: string
    readonly grievanceId: string
    readonly eventId: string
    readonly key: NotificationKey
    readonly dedupeKey: string
    readonly createdAt: string
  }): Promise<void>
  hasOpenReview(grievanceId: string): Promise<boolean>
  insertReview(input: {
    readonly reviewId: string
    readonly grievanceId: string
    readonly reason: ReviewReason
    readonly at: string
  }): Promise<void>
  insertAuditLog(input: {
    readonly eventId: string
    readonly requestId: string
    readonly runId: string | null
    readonly targetId: string
    readonly actor: 'AI_SYSTEM' | 'citizen' | 'officer' | 'admin'
    readonly actorId: string
    readonly action: string
    readonly model: string | null
    readonly tool: string | null
    readonly confidence: number | null
    readonly policyVersion: string | null
    readonly reason: ReviewReason | null
    readonly decisionSummary: string
    readonly outcome: 'SUCCEEDED' | 'DENIED' | 'FAILED' | 'REVIEW'
    readonly at: string
  }): Promise<void>
}

export type ExtensionStore = {
  withTransaction<T>(fn: (tx: ExtensionTx) => Promise<T>): Promise<T>
  listTasksByGrievance(grievanceId: string): Promise<StoredDepartmentTask[]>
  hasOpenRequiredTasks(grievanceId: string): Promise<boolean>
  getEscalationState(grievanceId: string): Promise<{
    readonly grievance: StoredGrievance | null
    readonly escalation: StoredEscalationRecord | null
    readonly events: StoredEscalationEvent[]
  }>
  listWorkOrdersByGrievance(grievanceId: string): Promise<WorkOrderHistoryItem[]>
  getGrievance(grievanceId: string): Promise<StoredGrievance | null>
}

export type { EscalationLevel, EscalationState, EscalationTrigger, GrievancePriority }
