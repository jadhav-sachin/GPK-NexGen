import type { z } from 'zod'
import {
  auditEvent,
  feedback,
  grievance,
  grievanceDetail,
  grievanceEvent,
  notification,
  notificationKey,
  priority,
  review,
  status,
} from '@nivaran/contracts'
import type { AuditActor, GrievanceIdentityRecord, SystemActor, TrustedPrincipal } from '../auth/index.js'
import type { DispatchKind, WorkOrder } from '../dispatch/index.js'
import type { CategoryPolicy, DepartmentDetail, PolicySnapshot, ReviewReason } from '../policy/index.js'

export type GrievanceStatus = z.infer<typeof status>
export type GrievancePriority = z.infer<typeof priority>
export type GrievanceDto = z.infer<typeof grievance>
export type GrievanceDetailDto = z.infer<typeof grievanceDetail>
export type GrievanceEventDto = z.infer<typeof grievanceEvent>
export type FeedbackDecision = z.infer<typeof feedback>['decision']
export type ReviewDto = z.infer<typeof review>
export type NotificationKey = z.infer<typeof notificationKey>
export type NotificationDto = z.infer<typeof notification>
export type StoredFeedback = {
  readonly feedbackId: string
  readonly grievanceId: string
  readonly citizenId: string
  readonly resolutionVersion: number
  readonly decision: FeedbackDecision
  readonly outcome?: 'COMPLETELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | null
  readonly rating?: number | null
  readonly dissatisfactionReason?:
    | 'PROBLEM_STILL_EXISTS'
    | 'WORK_INCOMPLETE'
    | 'RECURRED'
    | 'WRONG_LOCATION'
    | 'INCORRECT_INFO'
    | 'EVIDENCE_MISMATCH'
    | 'OTHER'
    | null
  readonly dissatisfactionNote?: string | null
  readonly comment: string | null
  readonly idempotencyKey: string
  readonly createdAt: string
}

export type AuditEventDto = z.infer<typeof auditEvent>

export type SystemCaller = {
  readonly kind: 'system'
  readonly actor: SystemActor
  readonly requestId: string
  readonly runId?: string | null
  readonly model?: string | null
  readonly tool?: string | null
}

export type HumanCaller = {
  readonly kind: 'human'
  readonly principal: TrustedPrincipal
  readonly actor: AuditActor
  readonly requestId: string
}

export type DomainCaller = SystemCaller | HumanCaller

export type StoredGrievance = {
  readonly grievanceId: string
  readonly reference: string
  readonly citizenId: string
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly assignee: string | null
  readonly broadLocation: string | null
  readonly description: string
  readonly summary: string | null
  readonly sentiment: string | null
  readonly confidence: number | null
  readonly priority: GrievancePriority
  readonly policyVersion: string | null
  readonly policySnapshot: PolicySnapshot | null
  readonly sensitive: boolean
  readonly identityHiding: boolean
  readonly status: GrievanceStatus
  readonly dueAt: string | null
  readonly reopenedAt: string | null
  readonly currentResolutionVersion: number | null
  readonly resolutionText: string | null
  readonly resolutionEvidence?: string | null
  readonly receiptId?: string | null
  readonly version: number
  readonly submittedAt: string
  readonly updatedAt: string
  readonly identity?: GrievanceIdentityRecord | undefined
}

export type StoredWorkOrder = WorkOrder & {
  readonly dispatchChannel: string
  readonly idempotencyKey: string
}

export type StoredRoutingReceipt = {
  readonly workOrderId: string
  readonly receiptId: string
  readonly outcome: string
  readonly at: string
  readonly simulated: true
}

export type StoredResolution = {
  readonly grievanceId: string
  readonly resolutionVersion: number
  readonly actorKind: 'system' | 'human'
  readonly actorId: string
  readonly workOrderId: string | null
  readonly receiptId: string | null
  readonly evidence: string
  readonly resolutionText: string
  readonly policyVersion: string
  readonly createdAt: string
}

export type StoredReview = {
  readonly reviewId: string
  readonly grievanceId: string
  readonly reason: ReviewReason
  readonly status: 'OPEN' | 'APPROVED' | 'REJECTED_RECOMMENDATION'
  readonly reviewerId: string | null
  readonly decisionReason: string | null
  readonly version: number
  readonly createdAt: string
  readonly updatedAt: string
}

export type StoredNotification = NotificationDto & {
  readonly citizenId: string
  readonly grievanceId: string
  readonly dedupeKey: string
}

export type IdempotencyRecord = {
  readonly scope: string
  readonly callerId: string
  readonly idempotencyKey: string
  readonly requestHash: string
  readonly statusCode: number
  readonly responseBody: unknown
}

export type CreateGrievanceRecord = {
  readonly grievanceId: string
  readonly reference: string
  readonly citizenId: string
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly assignee: string | null
  readonly broadLocation: string | null
  readonly description: string
  readonly summary: string | null
  readonly priority: GrievancePriority
  readonly policyVersion: string | null
  readonly policySnapshot: PolicySnapshot | null
  readonly sensitive: boolean
  readonly identityHiding: boolean
  readonly status: 'SUBMITTED'
  readonly dueAt: string | null
  readonly submittedAt: string
  readonly identity?: GrievanceIdentityRecord | undefined
}

export type UpdateGrievancePatch = {
  readonly categoryId?: string | null
  readonly departmentId?: string | null
  readonly assignee?: string | null
  readonly summary?: string | null
  readonly sentiment?: string | null
  readonly confidence?: number | null
  readonly priority?: GrievancePriority
  readonly policyVersion?: string | null
  readonly policySnapshot?: PolicySnapshot | null
  readonly sensitive?: boolean
  readonly identityHiding?: boolean
  readonly status?: GrievanceStatus
  readonly dueAt?: string | null
  readonly reopenedAt?: string | null
  readonly currentResolutionVersion?: number | null
  readonly updatedAt: string
}

export type GrievanceListFilters = {
  readonly citizenId?: string
  readonly departmentId?: string | null
  readonly includeUnassigned?: boolean
  readonly status?: GrievanceStatus | undefined
  readonly priority?: GrievancePriority | undefined
  readonly filterDepartmentId?: string | undefined
  readonly search?: string | undefined
  readonly cursor?: { readonly at: string; readonly id: string } | null
  readonly limit: number
}

export type ReviewListFilters = {
  readonly departmentId?: string | null
  readonly includeUnassigned?: boolean
  readonly isAdmin: boolean
  readonly cursor?: { readonly at: string; readonly id: string } | null
  readonly limit: number
}

export type AuditListFilters = {
  readonly departmentId?: string | null
  readonly includeUnassigned?: boolean
  readonly isAdmin: boolean
  readonly cursor?: { readonly at: string; readonly id: string } | null
  readonly limit: number
}

export interface GrievanceTx {
  getIdempotency(scope: string, callerId: string, key: string): Promise<IdempotencyRecord | null>
  saveIdempotency(record: IdempotencyRecord): Promise<void>

  getCategoryById?(categoryId: string): Promise<CategoryPolicy | null>
  getDepartmentById?(departmentId: string): Promise<DepartmentDetail | null>

  getGrievanceForUpdate(grievanceId: string): Promise<StoredGrievance | null>
  insertGrievance(record: CreateGrievanceRecord): Promise<StoredGrievance>
  updateGrievanceVersioned(
    grievanceId: string,
    expectedVersion: number,
    patch: UpdateGrievancePatch,
  ): Promise<StoredGrievance | null>

  insertEvent(event: {
    readonly eventId: string
    readonly grievanceId: string
    readonly actorKind: 'system' | 'human'
    readonly actorId: string
    readonly previous: GrievanceStatus | null
    readonly status: GrievanceStatus
    readonly reason: string | null
    readonly at: string
  }): Promise<GrievanceEventDto>

  getWorkOrderById(workOrderId: string): Promise<StoredWorkOrder | null>
  getWorkOrderByIdempotencyKey?(idempotencyKey: string): Promise<StoredWorkOrder | null>
  insertWorkOrder(order: {
    readonly workOrderId: string
    readonly grievanceId: string
    readonly action: DispatchKind
    readonly dispatchChannel: string
    readonly status: 'PENDING' | 'SENT' | 'COMPLETED' | 'FAILED'
    readonly receipt: { receiptId: string; outcome: string; at: string } | null
    readonly idempotencyKey: string
    readonly at: string
  }): Promise<StoredWorkOrder>
  updateWorkOrderStatus(
    workOrderId: string,
    status: 'SENT' | 'COMPLETED' | 'FAILED',
    receipt: { receiptId: string; outcome: string; at: string } | null,
    at: string,
  ): Promise<StoredWorkOrder | null>

  insertResolution(resolution: StoredResolution): Promise<StoredResolution>
  hasFeedbackDecision(grievanceId: string, resolutionVersion: number, decision: FeedbackDecision): Promise<boolean>
  insertFeedback(entry: {
    readonly feedbackId: string
    readonly grievanceId: string
    readonly citizenId: string
    readonly resolutionVersion: number
    readonly decision: FeedbackDecision
    readonly outcome?: 'COMPLETELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | null
    readonly rating?: number | null
    readonly dissatisfactionReason?:
      | 'PROBLEM_STILL_EXISTS'
      | 'WORK_INCOMPLETE'
      | 'RECURRED'
      | 'WRONG_LOCATION'
      | 'INCORRECT_INFO'
      | 'EVIDENCE_MISMATCH'
      | 'OTHER'
      | null
    readonly dissatisfactionNote?: string | null
    readonly comment: string | null
    readonly idempotencyKey: string
    readonly at: string
  }): Promise<void>

  getReviewForUpdate(reviewId: string): Promise<StoredReview | null>
  hasOpenReview(grievanceId: string): Promise<boolean>
  insertReview(entry: {
    readonly reviewId: string
    readonly grievanceId: string
    readonly reason: ReviewReason
    readonly at: string
  }): Promise<StoredReview>
  updateReviewVersioned(
    reviewId: string,
    expectedVersion: number,
    patch: {
      readonly status: 'APPROVED' | 'REJECTED_RECOMMENDATION'
      readonly reviewerId: string
      readonly decisionReason: string
      readonly updatedAt: string
    },
  ): Promise<StoredReview | null>

  insertNotification(entry: {
    readonly notificationId: string
    readonly citizenId: string
    readonly grievanceId: string
    readonly eventId: string
    readonly key: NotificationKey
    readonly resolutionVersion?: number | undefined
    readonly dedupeKey: string
    readonly createdAt: string
  }): Promise<StoredNotification | null>
  markNotificationReadVersioned(
    notificationId: string,
    citizenId: string,
    expectedVersion: number,
    readAt: string,
  ): Promise<StoredNotification | null>
  getNotificationById(notificationId: string): Promise<StoredNotification | null>

  insertAuditLog(entry: AuditEventDto & { readonly actorId: string; readonly decisionSummary: string }): Promise<void>
}

export interface GrievanceStore {
  withTransaction<T>(fn: (tx: GrievanceTx) => Promise<T>): Promise<T>
  getGrievance(grievanceId: string, includeIdentity: boolean): Promise<StoredGrievance | null>
  listGrievances(filters: GrievanceListFilters): Promise<{ items: StoredGrievance[]; nextCursor: string | null }>
  listEvents(
    grievanceId: string,
    cursor: { readonly at: string; readonly id: string } | null,
    limit: number,
  ): Promise<{ items: GrievanceEventDto[]; nextCursor: string | null }>
  listResolutions?(grievanceId: string): Promise<StoredResolution[]>
  listFeedback?(grievanceId: string): Promise<StoredFeedback[]>
  getLatestRoutingReceipt?(grievanceId: string): Promise<StoredRoutingReceipt | null>
  listReviews(filters: ReviewListFilters): Promise<{ items: ReviewDto[]; nextCursor: string | null }>
  getLatestReviewForGrievance?(grievanceId: string): Promise<StoredReview | null>
  listNotifications(
    citizenId: string,
    cursor: { readonly at: string; readonly id: string } | null,
    limit: number,
  ): Promise<{ items: StoredNotification[]; nextCursor: string | null }>
  listAuditLogs(filters: AuditListFilters): Promise<{ items: AuditEventDto[]; nextCursor: string | null }>
}
