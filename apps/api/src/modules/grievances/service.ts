import { randomUUID } from 'node:crypto'
import {
  grievance,
  grievanceDetail,
  review,
  type ErrorCode,
} from '@nivaran/contracts'
import {
  canAccessGrievance,
  canAccessIdentity,
  canAccessUnassignedQueue,
  toHumanActor,
  type GrievanceIdentityRecord,
} from '../auth/index.js'
import type { DispatchKind, SimulatedDispatchAdapter, WorkOrder } from '../dispatch/index.js'
import {
  DomainError,
  canCloseWithCurrentPolicy,
  canResolveWithCurrentPolicy,
  checkPolicyCurrency,
  computeDueAt,
  decodeTimeCursor,
  evaluatePolicyGate,
  hashRequestPayload,
  isJurisdictionCompatible,
  sanitizeAuditSummary,
  toPolicySnapshot,
  type CategoryPolicy,
  type DepartmentDetail,
  type PolicyRepository,
  type ReviewReason,
} from '../policy/index.js'
import {
  MAX_REFERENCE_ATTEMPTS,
  generateGrievanceReference,
  isReferenceUniqueViolation,
} from './reference.js'
import { isLegalTransition } from './transitions.js'
import type {
  AuditEventDto,
  DomainCaller,
  FeedbackDecision,
  GrievanceDetailDto,
  GrievanceDto,
  GrievanceEventDto,
  GrievancePriority,
  GrievanceStatus,
  GrievanceStore,
  GrievanceTx,
  HumanCaller,
  NotificationDto,
  NotificationKey,
  ReviewDto,
  StoredGrievance,
  SystemCaller,
} from './types.js'

export type CreateGrievanceInput = {
  readonly idempotencyKey: string
  readonly description: string
  readonly categoryId?: string | null
  readonly broadLocation?: string | null
  readonly priority?: GrievancePriority | null
  readonly summary?: string | null
  readonly identity?: GrievanceIdentityRecord | undefined
}

export type AssessGrievanceInput = {
  readonly grievanceId: string
  readonly expectedVersion: number
  readonly idempotencyKey: string
  readonly categoryId: string | null
  readonly confidence: number | null
  readonly summary: string
  readonly sentiment?: string | null
  readonly priority?: GrievancePriority | null
  readonly conflictingEvidence?: boolean
}

const INTERNAL_POLICY_SUMMARY_RE =
  /^(?:Eligible routine case under policy\b|Policy requires human review\b|Reopened grievance requires human review\b|Simulated routing dispatch ended with status\b|Mock dispatch failed\b)/i

export function isInternalPolicySummary(value: string | null | undefined): boolean {
  return Boolean(value && INTERNAL_POLICY_SUMMARY_RE.test(value.trim()))
}

function deriveSummaryFromDescription(description: string): string | null {
  const cleaned = description.replace(/\s+/g, ' ').trim()
  if (!cleaned) return null
  const firstSentence = cleaned.split(/[.?!।\n]/)[0]?.trim() || cleaned
  if (firstSentence.length <= 140) return firstSentence
  const slice = firstSentence.slice(0, 140)
  const lastSpace = slice.lastIndexOf(' ')
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()
}

export function resolveDisplaySummary(
  summary: string | null | undefined,
  description: string,
): string | null {
  const trimmed = summary?.trim()
  if (trimmed && !isInternalPolicySummary(trimmed)) return trimmed
  return deriveSummaryFromDescription(description)
}

function toGrievanceDto(g: StoredGrievance): GrievanceDto {
  return grievance.parse({
    grievanceId: g.grievanceId,
    reference: g.reference,
    status: g.status,
    priority: g.priority,
    categoryId: g.categoryId,
    departmentId: g.departmentId,
    summary: resolveDisplaySummary(g.summary, g.description),
    submittedAt: g.submittedAt,
    dueAt: g.dueAt,
    version: g.version,
  })
}

function toGrievanceDetailDto(
  g: StoredGrievance,
  extras?: {
    routingReceipt?: GrievanceDetailDto['routingReceipt']
    resolutions?: GrievanceDetailDto['resolutions']
    feedback?: GrievanceDetailDto['feedback']
    staffEvidence?: GrievanceDetailDto['staffEvidence']
  },
): GrievanceDetailDto {
  return grievanceDetail.parse({
    ...toGrievanceDto(g),
    description: g.description,
    location: g.broadLocation,
    assignee: g.assignee,
    resolutionVersion: g.currentResolutionVersion,
    resolution: g.resolutionText,
    ...(g.resolutionEvidence !== undefined ? { resolutionEvidence: g.resolutionEvidence } : {}),
    ...(g.receiptId !== undefined ? { receiptId: g.receiptId } : {}),
    ...(extras?.routingReceipt !== undefined ? { routingReceipt: extras.routingReceipt } : {}),
    ...(extras?.resolutions !== undefined ? { resolutions: extras.resolutions } : {}),
    ...(extras?.feedback !== undefined ? { feedback: extras.feedback } : {}),
    ...(extras?.staffEvidence !== undefined ? { staffEvidence: extras.staffEvidence } : {}),
  })
}

function callerId(caller: DomainCaller): string {
  return caller.kind === 'system' ? caller.actor.actorId : caller.principal.profile.userId
}

function callerRole(caller: DomainCaller): AuditEventDto['actor'] {
  return caller.kind === 'system' ? 'AI_SYSTEM' : caller.principal.profile.role
}

function assertStaff(caller: DomainCaller): HumanCaller {
  if (caller.kind !== 'human') {
    throw new DomainError('FORBIDDEN', 'Human staff authorization required')
  }
  if (caller.principal.profile.role === 'citizen') {
    throw new DomainError('FORBIDDEN', 'Staff permissions required')
  }
  return caller
}

function assertGrievanceReadAccess(caller: DomainCaller, target: StoredGrievance): void {
  if (caller.kind === 'system') return
  const allowed = canAccessGrievance(caller.principal, {
    citizenId: target.citizenId,
    departmentId: target.departmentId,
    identityHiding: target.identityHiding,
  })
  if (!allowed) {
    throw new DomainError('FORBIDDEN', 'Access denied for this grievance')
  }
}

function assertStaffMutationAccess(caller: DomainCaller, target: StoredGrievance): void {
  if (caller.kind === 'system') return
  if (caller.principal.profile.role === 'citizen') {
    throw new DomainError('FORBIDDEN', 'Staff permissions required')
  }
  assertGrievanceReadAccess(caller, target)
}

function notificationKeyForStatus(status: GrievanceStatus): NotificationKey | null {
  switch (status) {
    case 'SUBMITTED': return 'grievance.submitted'
    case 'HUMAN_REVIEW': return 'grievance.review'
    case 'ASSIGNED': return 'grievance.assigned'
    case 'IN_PROGRESS': return 'grievance.inProgress'
    case 'RESOLVED': return 'grievance.resolved'
    case 'CLOSED': return 'grievance.closed'
    case 'REOPENED': return 'grievance.reopened'
    default: return null
  }
}

export function createGrievanceService(deps: {
  store: GrievanceStore
  policies: PolicyRepository
  dispatchAdapter: SimulatedDispatchAdapter
  now?: () => Date
  districtTimeZone?: string
  referenceSuffixGenerator?: () => string
  hasOpenRequiredTasks?: (grievanceId: string) => Promise<boolean>
  onDisputeReopened?: (input: {
    grievanceId: string
    reason: string
    requestId: string
    actorId: string
  }) => Promise<void>
}) {
  const { store, policies, dispatchAdapter } = deps
  const now = deps.now ?? (() => new Date())
  const districtTimeZone = deps.districtTimeZone
  const referenceSuffixGenerator = deps.referenceSuffixGenerator

  async function recordAudit(
    tx: GrievanceTx,
    caller: DomainCaller,
    entry: {
      targetId: string
      action: string
      confidence?: number | null
      policyVersion?: string | null
      reason?: ReviewReason | null
      decisionSummary: string
      outcome: AuditEventDto['outcome']
      at: string
    },
  ) {
    await tx.insertAuditLog({
      eventId: randomUUID(),
      requestId: caller.requestId,
      runId: caller.kind === 'system' ? (caller.runId ?? null) : null,
      targetId: entry.targetId,
      at: entry.at,
      actor: callerRole(caller),
      actorId: callerId(caller),
      action: entry.action,
      model: caller.kind === 'system' ? (caller.model ?? null) : null,
      tool: caller.kind === 'system' ? (caller.tool ?? null) : null,
      confidence: entry.confidence ?? null,
      policyVersion: entry.policyVersion ?? null,
      reason: entry.reason ?? null,
      decisionSummary: sanitizeAuditSummary(entry.decisionSummary),
      outcome: entry.outcome,
    })
  }

  function readCategoryInTx(tx: GrievanceTx, categoryId: string): Promise<CategoryPolicy | null> {
    return tx.getCategoryById ? tx.getCategoryById(categoryId) : policies.getCategoryById(categoryId)
  }

  function readDepartmentInTx(tx: GrievanceTx, departmentId: string): Promise<DepartmentDetail | null> {
    return tx.getDepartmentById ? tx.getDepartmentById(departmentId) : policies.getDepartmentById(departmentId)
  }

  async function checkIdempotency<T>(
    tx: GrievanceTx,
    scope: string,
    actorId: string,
    idempotencyKey: string,
    payload: unknown,
  ): Promise<{ hit: true; value: T } | { hit: false; requestHash: string }> {
    const requestHash = hashRequestPayload(payload)
    const existing = await tx.getIdempotency(scope, actorId, idempotencyKey)
    if (!existing) return { hit: false, requestHash }
    if (existing.requestHash !== requestHash) {
      throw new DomainError('CONFLICT', 'Idempotency key reused with a different request payload')
    }
    return { hit: true, value: existing.responseBody as T }
  }

  async function emitTransitionEffects(
    tx: GrievanceTx,
    caller: DomainCaller,
    params: {
      grievance: StoredGrievance
      previousStatus: GrievanceStatus | null
      nextStatus: GrievanceStatus
      reason: string | null
      resolutionVersion?: number
      at: string
    },
  ) {
    const actorKind = caller.kind === 'system' ? 'system' : 'human'
    const event = await tx.insertEvent({
      eventId: randomUUID(),
      grievanceId: params.grievance.grievanceId,
      actorKind,
      actorId: callerId(caller),
      previous: params.previousStatus,
      status: params.nextStatus,
      reason: params.reason,
      at: params.at,
    })
    const nKey = notificationKeyForStatus(params.nextStatus)
    if (nKey) {
      await tx.insertNotification({
        notificationId: randomUUID(),
        citizenId: params.grievance.citizenId,
        grievanceId: params.grievance.grievanceId,
        eventId: event.eventId,
        key: nKey,
        resolutionVersion: params.resolutionVersion,
        dedupeKey: `${nKey}:${event.eventId}`,
        createdAt: params.at,
      })
    }
    return event
  }

  async function routeStalePolicyToReviewInTx(
    tx: GrievanceTx,
    caller: DomainCaller,
    current: StoredGrievance,
    reason: ReviewReason,
    action: string,
    policyVersion: string | null,
    summary: string,
  ): Promise<DomainError> {
    const at = now().toISOString()
    if (current.status !== 'HUMAN_REVIEW' && current.status !== 'CLOSED') {
      const updated = await tx.updateGrievanceVersioned(current.grievanceId, current.version, {
        status: 'HUMAN_REVIEW',
        sensitive: current.sensitive || reason === 'SENSITIVE',
        identityHiding: current.identityHiding || reason === 'IDENTITY_HIDING',
        updatedAt: at,
      })
      if (updated) {
        await emitTransitionEffects(tx, caller, {
          grievance: updated,
          previousStatus: current.status,
          nextStatus: 'HUMAN_REVIEW',
          reason,
          at,
        })
        if (!(await tx.hasOpenReview(current.grievanceId))) {
          await tx.insertReview({
            reviewId: randomUUID(),
            grievanceId: current.grievanceId,
            reason,
            at,
          })
        }
      }
    }
    await recordAudit(tx, caller, {
      targetId: current.grievanceId,
      action,
      policyVersion,
      reason,
      decisionSummary: summary,
      outcome: 'DENIED',
      at,
    })
    return new DomainError('CONFLICT', 'Category policy changed; routed to human review')
  }

  async function createGrievanceInTx(
    tx: GrievanceTx,
    caller: DomainCaller,
    input: CreateGrievanceInput,
  ): Promise<GrievanceDto> {
    if (caller.kind !== 'human' || caller.principal.profile.role !== 'citizen') {
      throw new DomainError('FORBIDDEN', 'Only an authenticated citizen confirmation can create a grievance')
    }
    const citizenId = caller.principal.profile.userId
    const idem = await checkIdempotency<GrievanceDto>(
      tx,
      'create_grievance',
      citizenId,
      input.idempotencyKey,
      input,
    )
    if (idem.hit) return idem.value

    const policy = input.categoryId ? await readCategoryInTx(tx, input.categoryId) : null
    const department = policy ? await readDepartmentInTx(tx, policy.responsibleDepartmentId) : null

    const submittedAt = now().toISOString()
    const snapshot = policy ? toPolicySnapshot(policy) : null
    const dueAt = policy ? computeDueAt(submittedAt, policy.slaDays) : null
    const sensitive = policy ? policy.sensitive : false
    const identityHiding = policy ? policy.identityHiding : false
    const resolvedDepartmentId = policy && department ? department.departmentId : null
    const grievanceId = randomUUID()
    let created: StoredGrievance | undefined
    for (let attempt = 0; attempt < MAX_REFERENCE_ATTEMPTS; attempt++) {
      const reference = generateGrievanceReference({
        departmentId: resolvedDepartmentId,
        sensitive,
        identityHiding,
        submittedAt,
        timeZone: districtTimeZone,
        suffixGenerator: referenceSuffixGenerator,
      })
      try {
        created = await tx.insertGrievance({
          grievanceId,
          reference,
          citizenId,
          categoryId: policy ? policy.categoryId : null,
          departmentId: resolvedDepartmentId,
          assignee: policy ? policy.defaultAssignee : null,
          broadLocation: input.broadLocation ?? null,
          description: input.description,
          summary: input.summary ?? null,
          priority: input.priority ?? policy?.defaultPriority ?? 'MEDIUM',
          policyVersion: policy ? policy.policyVersion : null,
          policySnapshot: snapshot,
          sensitive,
          identityHiding,
          status: 'SUBMITTED',
          dueAt,
          submittedAt,
          identity: input.identity,
        })
        break
      } catch (error) {
        if (isReferenceUniqueViolation(error) && attempt < MAX_REFERENCE_ATTEMPTS - 1) {
          continue
        }
        throw error
      }
    }
    if (!created) {
      throw new DomainError('CONFLICT', 'Unable to allocate unique grievance reference')
    }

    await emitTransitionEffects(tx, caller, {
      grievance: created,
      previousStatus: null,
      nextStatus: 'SUBMITTED',
      reason: null,
      at: submittedAt,
    })

    await recordAudit(tx, caller, {
      targetId: created.grievanceId,
      action: 'grievance.create',
      policyVersion: created.policyVersion,
      decisionSummary: 'Grievance created after explicit citizen confirmation',
      outcome: 'SUCCEEDED',
      at: submittedAt,
    })

    const dto = toGrievanceDto(created)
    await tx.saveIdempotency({
      scope: 'create_grievance',
      callerId: citizenId,
      idempotencyKey: input.idempotencyKey,
      requestHash: idem.requestHash,
      statusCode: 201,
      responseBody: dto,
    })
    return dto
  }

  return {
    createGrievanceInTx,

    // Callable only by authenticated citizen confirmation handler (never by AI_SYSTEM).
    async createGrievance(caller: DomainCaller, input: CreateGrievanceInput): Promise<GrievanceDto> {
      return store.withTransaction(tx => createGrievanceInTx(tx, caller, input))
    },

    async assessAndGate(caller: DomainCaller, input: AssessGrievanceInput): Promise<GrievanceDto> {
      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `assess:${input.grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getGrievanceForUpdate(input.grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)
        if (!['SUBMITTED', 'ASSESSING', 'REOPENED'].includes(existing.status)) {
          throw new DomainError('CONFLICT', 'Grievance cannot be assessed in its current status')
        }
        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }

        const policy = input.categoryId ? await readCategoryInTx(tx, input.categoryId) : null
        const department = policy ? await readDepartmentInTx(tx, policy.responsibleDepartmentId) : null

        const jurisdictionKnown = Boolean(
          department &&
            existing.broadLocation &&
            isJurisdictionCompatible(department, existing.broadLocation),
        )

        const decision = evaluatePolicyGate({
          policy,
          confidence: input.confidence,
          ...(input.conflictingEvidence !== undefined ? { conflictingEvidence: input.conflictingEvidence } : {}),
          jurisdictionKnown,
        })

        const at = now().toISOString()
        const nextStatus = decision.targetStatus
        const nextDeptId =
          nextStatus === 'ASSIGNED' && department
            ? department.departmentId
            : policy && department && decision.reason !== 'UNKNOWN_JURISDICTION'
              ? department.departmentId
              : null
        const dueAt = existing.dueAt ?? (policy ? computeDueAt(existing.submittedAt, policy.slaDays) : null)

        const preservedSummary =
          existing.summary && !isInternalPolicySummary(existing.summary)
            ? existing.summary
            : input.summary && !isInternalPolicySummary(input.summary)
              ? input.summary
              : deriveSummaryFromDescription(existing.description)

        const updated = await tx.updateGrievanceVersioned(existing.grievanceId, existing.version, {
          categoryId: policy ? policy.categoryId : null,
          departmentId: nextDeptId,
          assignee: policy ? policy.defaultAssignee : null,
          summary: preservedSummary,
          sentiment: input.sentiment ?? null,
          confidence: input.confidence,
          priority: input.priority ?? policy?.defaultPriority ?? existing.priority,
          policyVersion: policy ? policy.policyVersion : null,
          policySnapshot: policy ? toPolicySnapshot(policy) : null,
          sensitive: policy ? policy.sensitive : existing.sensitive,
          identityHiding: policy ? policy.identityHiding : existing.identityHiding,
          status: nextStatus,
          dueAt,
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        await emitTransitionEffects(tx, caller, {
          grievance: updated,
          previousStatus: existing.status,
          nextStatus,
          reason: decision.reason,
          at,
        })

        if (nextStatus === 'HUMAN_REVIEW' && decision.reason && !(await tx.hasOpenReview(updated.grievanceId))) {
          await tx.insertReview({
            reviewId: randomUUID(),
            grievanceId: updated.grievanceId,
            reason: decision.reason,
            at,
          })
        }

        await recordAudit(tx, caller, {
          targetId: updated.grievanceId,
          action: 'grievance.assess_gate',
          confidence: input.confidence,
          policyVersion: updated.policyVersion,
          reason: decision.reason,
          decisionSummary:
            nextStatus === 'HUMAN_REVIEW'
              ? `Routed to human review (${decision.reason})`
              : `Assigned to ${nextDeptId} under current policy`,
          outcome: nextStatus === 'HUMAN_REVIEW' ? 'REVIEW' : 'SUCCEEDED',
          at,
        })

        const dto = toGrievanceDto(updated)
        await tx.saveIdempotency({
          scope: `assess:${input.grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async assignGrievance(
      caller: DomainCaller,
      grievanceId: string,
      input: {
        departmentId: string
        assignee?: string | undefined
        reason: string
        expectedVersion: number
        idempotencyKey: string
      },
    ): Promise<GrievanceDto> {
      const outcome = await store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `assign:${grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return { ok: true as const, dto: idem.value }

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)

        const dept = await readDepartmentInTx(tx, input.departmentId)
        if (!dept) {
          await recordAudit(tx, caller, {
            targetId: grievanceId,
            action: 'grievance.assign',
            decisionSummary: 'Denied assignment to unknown department',
            outcome: 'DENIED',
            at: now().toISOString(),
          })
          return { ok: false as const, error: new DomainError('VALIDATION', 'Unknown target department') }
        }

        if (caller.kind === 'system' && existing.categoryId) {
          const currentPolicy = await readCategoryInTx(tx, existing.categoryId)
          const currency = checkPolicyCurrency(existing.policySnapshot, currentPolicy)
          if (currency.stale || currentPolicy?.sensitive || currentPolicy?.identityHiding) {
            const error = await routeStalePolicyToReviewInTx(
              tx,
              caller,
              existing,
              currency.stale ? currency.reason : currentPolicy?.identityHiding ? 'IDENTITY_HIDING' : 'SENSITIVE',
              'grievance.assign',
              currentPolicy?.policyVersion ?? null,
              'Blocked automated assignment due to changed or protected category policy',
            )
            return { ok: false as const, error }
          }
        }

        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }
        if (existing.status !== 'ASSIGNED' && !isLegalTransition(existing.status, 'ASSIGNED')) {
          throw new DomainError('CONFLICT', 'Invalid state transition to ASSIGNED')
        }

        const at = now().toISOString()
        const updated = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
          departmentId: dept.departmentId,
          assignee: input.assignee ?? existing.assignee ?? dept.departmentName,
          status: 'ASSIGNED',
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        await emitTransitionEffects(tx, caller, {
          grievance: updated,
          previousStatus: existing.status,
          nextStatus: 'ASSIGNED',
          reason: input.reason,
          at,
        })
        await recordAudit(tx, caller, {
          targetId: grievanceId,
          action: 'grievance.assign',
          policyVersion: updated.policyVersion,
          decisionSummary: `Assigned grievance to ${dept.departmentId}`,
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toGrievanceDto(updated)
        await tx.saveIdempotency({
          scope: `assign:${grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return { ok: true as const, dto }
      })
      if (!outcome.ok) throw outcome.error
      return outcome.dto
    },

    async routeFailedActionToReview(
      caller: DomainCaller,
      grievanceId: string,
      input: { expectedVersion: number; idempotencyKey: string; summary: string; reason?: ReviewReason },
    ): Promise<GrievanceDto> {
      const reviewReason: ReviewReason = input.reason ?? 'FAILED_ACTION'
      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `failed_action_review:${grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)
        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }
        if (existing.status === 'CLOSED') {
          throw new DomainError('CONFLICT', 'Closed grievance cannot move to review via failed dispatch')
        }

        const currentPolicy =
          reviewReason !== 'FAILED_ACTION' && existing.categoryId
            ? await readCategoryInTx(tx, existing.categoryId)
            : null
        const at = now().toISOString()
        const updated =
          existing.status === 'HUMAN_REVIEW'
            ? existing
            : await tx.updateGrievanceVersioned(grievanceId, existing.version, {
                status: 'HUMAN_REVIEW',
                ...(currentPolicy
                  ? {
                      policyVersion: currentPolicy.policyVersion,
                      policySnapshot: toPolicySnapshot(currentPolicy),
                      sensitive: currentPolicy.sensitive,
                      identityHiding: currentPolicy.identityHiding,
                    }
                  : {}),
                updatedAt: at,
              })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        if (existing.status !== 'HUMAN_REVIEW') {
          await emitTransitionEffects(tx, caller, {
            grievance: updated,
            previousStatus: existing.status,
            nextStatus: 'HUMAN_REVIEW',
            reason: reviewReason,
            at,
          })
        }
        if (!(await tx.hasOpenReview(grievanceId))) {
          await tx.insertReview({
            reviewId: randomUUID(),
            grievanceId,
            reason: reviewReason,
            at,
          })
        }
        await recordAudit(tx, caller, {
          targetId: grievanceId,
          action:
            reviewReason === 'FAILED_ACTION'
              ? 'grievance.failed_action_review'
              : reviewReason === 'DISPUTE'
                ? 'grievance.dispute_review'
                : 'grievance.policy_change_review',
          policyVersion: updated.policyVersion,
          reason: reviewReason,
          decisionSummary: input.summary,
          outcome: 'REVIEW',
          at,
        })

        const dto = toGrievanceDto(updated)
        await tx.saveIdempotency({
          scope: `failed_action_review:${grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async startProgress(
      caller: DomainCaller,
      grievanceId: string,
      input: { expectedVersion: number; idempotencyKey: string; reason?: string },
    ): Promise<GrievanceDto> {
      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `in_progress:${grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)
        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }
        if (!isLegalTransition(existing.status, 'IN_PROGRESS')) {
          throw new DomainError('CONFLICT', 'Invalid state transition to IN_PROGRESS')
        }
        const at = now().toISOString()
        const updated = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
          status: 'IN_PROGRESS',
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        await emitTransitionEffects(tx, caller, {
          grievance: updated,
          previousStatus: existing.status,
          nextStatus: 'IN_PROGRESS',
          reason: input.reason ?? null,
          at,
        })
        await recordAudit(tx, caller, {
          targetId: grievanceId,
          action: 'grievance.in_progress',
          policyVersion: updated.policyVersion,
          decisionSummary: 'Grievance moved to IN_PROGRESS',
          outcome: 'SUCCEEDED',
          at,
        })
        const dto = toGrievanceDto(updated)
        await tx.saveIdempotency({
          scope: `in_progress:${grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async createWorkOrder(
      caller: DomainCaller,
      grievanceId: string,
      input: { action: DispatchKind; expectedVersion: number; idempotencyKey: string },
    ): Promise<WorkOrder> {
      const targetPrecheck = await store.getGrievance(grievanceId, false)
      if (!targetPrecheck) throw new DomainError('NOT_FOUND', 'Grievance not found')
      assertStaffMutationAccess(caller, targetPrecheck)

      const dept = targetPrecheck.departmentId
        ? await policies.getDepartmentById(targetPrecheck.departmentId)
        : null
      const dispatchChannel = dept?.contactChannel ?? 'internal_mock_dispatch'

      // Phase 1: short transaction to persist PENDING order and check idempotency/version.
      const phase1 = await store.withTransaction(async tx => {
        const idem = await checkIdempotency<WorkOrder>(
          tx,
          `work_order:${grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return { replay: true as const, order: idem.value }

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)
        if (existing.status === 'CLOSED') {
          throw new DomainError('CONFLICT', 'Cannot dispatch work order for closed grievance')
        }

        // Check existing work order before enforcing expectedVersion so crash recovery
        // can replay or resume a PENDING order even if grievance version advanced later.
        const existingByKey = tx.getWorkOrderByIdempotencyKey
          ? await tx.getWorkOrderByIdempotencyKey(input.idempotencyKey)
          : null
        if (existingByKey) {
          if (existingByKey.grievanceId !== grievanceId || existingByKey.action !== input.action) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with a different request payload')
          }
          if (existingByKey.status !== 'PENDING') {
            return {
              replay: true as const,
              order: {
                workOrderId: existingByKey.workOrderId,
                grievanceId: existingByKey.grievanceId,
                action: existingByKey.action,
                simulated: true as const,
                status: existingByKey.status,
                receipt: existingByKey.receipt,
              },
            }
          }
          return {
            replay: false as const,
            order: existingByKey,
            requestHash: idem.requestHash,
            policyVersion: existing.policyVersion,
          }
        }

        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }

        const at = now().toISOString()
        const order = await tx.insertWorkOrder({
          workOrderId: randomUUID(),
          grievanceId,
          action: input.action,
          dispatchChannel,
          status: 'PENDING',
          receipt: null,
          idempotencyKey: input.idempotencyKey,
          at,
        })
        return { replay: false as const, order, requestHash: idem.requestHash, policyVersion: existing.policyVersion }
      })

      if (phase1.replay) return phase1.order

      // Phase 2: internal simulated dispatch outside any DB transaction.
      const result = await dispatchAdapter.dispatch({
        workOrderId: phase1.order.workOrderId,
        grievanceId,
        action: input.action,
        dispatchChannel,
      })

      // Phase 3: persist outcome and audit log atomically.
      return store.withTransaction(async tx => {
        const at = now().toISOString()
        const receipt =
          result.status === 'COMPLETED'
            ? { receiptId: result.receiptId, outcome: result.outcome, at: result.at }
            : null
        const updated = await tx.updateWorkOrderStatus(phase1.order.workOrderId, result.status, receipt, at)
        if (!updated) {
          // Another competing worker already finalized this PENDING work order; preserve its receipt & audit.
          const finalized = await tx.getWorkOrderById(phase1.order.workOrderId)
          const winner = finalized ?? phase1.order
          return {
            workOrderId: winner.workOrderId,
            grievanceId: winner.grievanceId,
            action: winner.action,
            simulated: true,
            status: winner.status,
            receipt: winner.receipt,
          }
        }

        await recordAudit(tx, caller, {
          targetId: grievanceId,
          action: `work_order.${input.action.toLowerCase()}`,
          policyVersion: phase1.policyVersion,
          reason: result.status === 'FAILED' ? 'FAILED_ACTION' : null,
          decisionSummary:
            result.status === 'FAILED'
              ? `Simulated ${input.action} dispatch failed`
              : `Simulated ${input.action} dispatch status ${result.status}`,
          outcome: result.status === 'FAILED' ? 'FAILED' : 'SUCCEEDED',
          at,
        })

        const publicOrder: WorkOrder = {
          workOrderId: updated.workOrderId,
          grievanceId: updated.grievanceId,
          action: updated.action,
          simulated: true,
          status: updated.status,
          receipt: updated.receipt,
        }
        await tx.saveIdempotency({
          scope: `work_order:${grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: phase1.requestHash,
          statusCode: 200,
          responseBody: publicOrder,
        })
        return publicOrder
      })
    },

    async resolveGrievance(
      caller: DomainCaller,
      grievanceId: string,
      input: {
        evidence: string
        resolution: string
        expectedVersion: number
        idempotencyKey: string
        workOrderId?: string
      },
    ): Promise<GrievanceDetailDto> {
      const outcome = await store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDetailDto>(
          tx,
          `resolve:${grievanceId}`,
          callerId(caller),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return { ok: true as const, dto: idem.value }

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(caller, existing)

        const currentPolicy = existing.categoryId
          ? await readCategoryInTx(tx, existing.categoryId)
          : null

        if (caller.kind === 'system') {
          const currency = checkPolicyCurrency(existing.policySnapshot, currentPolicy)
          if (currency.stale) {
            const error = await routeStalePolicyToReviewInTx(
              tx,
              caller,
              existing,
              currency.reason,
              'grievance.resolve',
              currentPolicy?.policyVersion ?? null,
              'Blocked automated resolution because category policy changed since assessment',
            )
            return { ok: false as const, error }
          }
        }

        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }
        if (!isLegalTransition(existing.status, 'RESOLVED')) {
          throw new DomainError('CONFLICT', 'Invalid state transition to RESOLVED')
        }
        if (deps.hasOpenRequiredTasks && (await deps.hasOpenRequiredTasks(grievanceId))) {
          await recordAudit(tx, caller, {
            targetId: grievanceId,
            action: 'grievance.resolve',
            policyVersion: currentPolicy?.policyVersion ?? existing.policyVersion,
            reason: 'FAILED_ACTION',
            decisionSummary: 'Blocked resolution while required department tasks remain open',
            outcome: 'DENIED',
            at: now().toISOString(),
          })
          return {
            ok: false as const,
            error: new DomainError('CONFLICT', 'Cannot resolve grievance while required department tasks remain open'),
          }
        }

        let workOrderId: string | null = null
        let receiptId: string | null = null
        if (input.workOrderId) {
          const order = await tx.getWorkOrderById(input.workOrderId)
          if (
            !order ||
            order.grievanceId !== grievanceId ||
            order.action !== 'RESOLUTION' ||
            order.status !== 'COMPLETED' ||
            !order.receipt
          ) {
            await recordAudit(tx, caller, {
              targetId: grievanceId,
              action: 'grievance.resolve',
              policyVersion: currentPolicy?.policyVersion ?? existing.policyVersion,
              reason: 'FAILED_ACTION',
              decisionSummary: 'Rejected resolution with missing, wrong-type, incomplete, or foreign work order receipt',
              outcome: 'DENIED',
              at: now().toISOString(),
            })
            return {
              ok: false as const,
              error: new DomainError('CONFLICT', 'Resolution requires a completed RESOLUTION work order for this grievance'),
            }
          }
          workOrderId = order.workOrderId
          receiptId = order.receipt.receiptId
        }

        const permit = canResolveWithCurrentPolicy({
          policy: currentPolicy,
          actorIsSystem: caller.kind === 'system',
          hasVerifiedCompletionReceipt: Boolean(workOrderId && receiptId),
        })
        if (!permit.allowed) {
          const at = now().toISOString()
          await recordAudit(tx, caller, {
            targetId: grievanceId,
            action: 'grievance.resolve',
            policyVersion: currentPolicy?.policyVersion ?? existing.policyVersion,
            reason: permit.reason === 'MISSING_RECEIPT' ? 'FAILED_ACTION' : permit.reason,
            decisionSummary: `Automated resolution denied (${permit.reason})`,
            outcome: 'DENIED',
            at,
          })
          return {
            ok: false as const,
            error: new DomainError(
              permit.reason === 'MISSING_RECEIPT' ? 'CONFLICT' : 'FORBIDDEN',
              'Current policy does not permit automated resolution',
            ),
          }
        }

        const at = now().toISOString()
        const nextResolutionVersion = (existing.currentResolutionVersion ?? 0) + 1
        const policyVersionToPersist = currentPolicy?.policyVersion ?? existing.policyVersion
        if (!policyVersionToPersist) {
          throw new DomainError('CONFLICT', 'Resolved case requires an active policy version')
        }

        await tx.insertResolution({
          grievanceId,
          resolutionVersion: nextResolutionVersion,
          actorKind: caller.kind === 'system' ? 'system' : 'human',
          actorId: callerId(caller),
          workOrderId,
          receiptId,
          evidence: input.evidence,
          resolutionText: input.resolution,
          policyVersion: policyVersionToPersist,
          createdAt: at,
        })

        const updated = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
          status: 'RESOLVED',
          currentResolutionVersion: nextResolutionVersion,
          policyVersion: policyVersionToPersist,
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        await emitTransitionEffects(tx, caller, {
          grievance: updated,
          previousStatus: existing.status,
          nextStatus: 'RESOLVED',
          reason: null,
          resolutionVersion: nextResolutionVersion,
          at,
        })

        await recordAudit(tx, caller, {
          targetId: grievanceId,
          action: 'grievance.resolve',
          policyVersion: policyVersionToPersist,
          decisionSummary: `Recorded immutable resolution v${nextResolutionVersion}`,
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toGrievanceDetailDto({
          ...updated,
          resolutionText: input.resolution,
          resolutionEvidence: input.evidence,
          receiptId,
        })
        await tx.saveIdempotency({
          scope: `resolve:${grievanceId}`,
          callerId: callerId(caller),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return { ok: true as const, dto }
      })
      if (!outcome.ok) throw outcome.error
      return outcome.dto
    },

    async closeGrievance(
      caller: DomainCaller,
      grievanceId: string,
      input: { reason: string; expectedVersion: number; idempotencyKey: string },
    ): Promise<GrievanceDto> {
      // AI_SYSTEM and citizens can NEVER call authorized staff closure directly.
      const staff = assertStaff(caller)

      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `close:${grievanceId}`,
          callerId(staff),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(staff, existing)
        if (existing.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }
        if (!isLegalTransition(existing.status, 'CLOSED')) {
          throw new DomainError('CONFLICT', 'Invalid state transition to CLOSED')
        }

        const currentPolicy = existing.categoryId
          ? await readCategoryInTx(tx, existing.categoryId)
          : null

        const permit = canCloseWithCurrentPolicy({
          policy: currentPolicy,
          actorIsSystem: false,
          isCitizenConfirm: false,
          isAuthorizedHuman: true,
          hasClosureReason: Boolean(input.reason.trim()),
        })
        if (!permit.allowed) {
          throw new DomainError('FORBIDDEN', 'Closure not permitted by current policy')
        }

        const at = now().toISOString()
        const updated = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
          status: 'CLOSED',
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent update detected')

        await emitTransitionEffects(tx, staff, {
          grievance: updated,
          previousStatus: existing.status,
          nextStatus: 'CLOSED',
          reason: input.reason,
          ...(updated.currentResolutionVersion !== null ? { resolutionVersion: updated.currentResolutionVersion } : {}),
          at,
        })

        await recordAudit(tx, staff, {
          targetId: grievanceId,
          action: 'grievance.close',
          policyVersion: currentPolicy?.policyVersion ?? updated.policyVersion,
          decisionSummary: 'Grievance closed by authorized human reviewer',
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toGrievanceDto(updated)
        await tx.saveIdempotency({
          scope: `close:${grievanceId}`,
          callerId: callerId(staff),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async submitFeedback(
      caller: DomainCaller,
      grievanceId: string,
      input: {
        resolutionVersion: number
        decision: FeedbackDecision
        outcome?: 'COMPLETELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | undefined
        rating?: number | null | undefined
        dissatisfactionReason?:
          | 'PROBLEM_STILL_EXISTS'
          | 'WORK_INCOMPLETE'
          | 'RECURRED'
          | 'WRONG_LOCATION'
          | 'INCORRECT_INFO'
          | 'EVIDENCE_MISMATCH'
          | 'OTHER'
          | null
          | undefined
        dissatisfactionNote?: string | null | undefined
        comment?: string | undefined
        idempotencyKey: string
      },
    ): Promise<GrievanceDto> {
      if (caller.kind !== 'human' || caller.principal.profile.role !== 'citizen') {
        throw new DomainError('FORBIDDEN', 'Only the grievance owner may submit resolution feedback')
      }
      // Enforce Phase 02 structured outcome + dissatisfaction rules when outcome is supplied.
      if (input.outcome) {
        if (input.outcome === 'COMPLETELY_RESOLVED' && input.decision !== 'CONFIRM') {
          throw new DomainError('VALIDATION', 'COMPLETELY_RESOLVED outcome must confirm resolution')
        }
        if (
          (input.outcome === 'PARTIALLY_RESOLVED' || input.outcome === 'NOT_RESOLVED') &&
          input.decision !== 'DISPUTE'
        ) {
          throw new DomainError('VALIDATION', 'Partial or unresolved outcome must initiate a dispute')
        }
        if (
          (input.outcome === 'PARTIALLY_RESOLVED' || input.outcome === 'NOT_RESOLVED') &&
          !input.dissatisfactionReason
        ) {
          throw new DomainError('VALIDATION', 'Dissatisfaction reason is required for partial or unresolved feedback')
        }
        if (
          input.dissatisfactionReason === 'OTHER' &&
          !(input.dissatisfactionNote?.trim() || input.comment?.trim())
        ) {
          throw new DomainError('VALIDATION', 'A brief explanation is required when selecting Other')
        }
      }
      const citizenId = caller.principal.profile.userId
      let disputeReopened = false

      const result = await store.withTransaction(async tx => {
        const idem = await checkIdempotency<GrievanceDto>(
          tx,
          `feedback:${grievanceId}`,
          citizenId,
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getGrievanceForUpdate(grievanceId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Grievance not found')
        if (existing.citizenId !== citizenId) {
          throw new DomainError('FORBIDDEN', 'Cannot submit feedback for another citizen grievance')
        }
        if (existing.currentResolutionVersion === null || existing.currentResolutionVersion !== input.resolutionVersion) {
          throw new DomainError('CONFLICT', 'Feedback must reference the current resolution version')
        }
        if (existing.status !== 'RESOLVED' && existing.status !== 'CLOSED') {
          throw new DomainError('CONFLICT', 'Feedback is only valid when grievance is RESOLVED or CLOSED')
        }

        const currentPolicy = existing.categoryId
          ? await readCategoryInTx(tx, existing.categoryId)
          : null

        const alreadyDecided = await tx.hasFeedbackDecision(
          grievanceId,
          input.resolutionVersion,
          input.decision,
        )
        if (alreadyDecided) {
          const dto = toGrievanceDto(existing)
          await tx.saveIdempotency({
            scope: `feedback:${grievanceId}`,
            callerId: citizenId,
            idempotencyKey: input.idempotencyKey,
            requestHash: idem.requestHash,
            statusCode: 200,
            responseBody: dto,
          })
          return dto
        }

        const at = now().toISOString()
        await tx.insertFeedback({
          feedbackId: randomUUID(),
          grievanceId,
          citizenId,
          resolutionVersion: input.resolutionVersion,
          decision: input.decision,
          outcome: input.outcome ?? null,
          rating: input.rating ?? null,
          dissatisfactionReason: input.dissatisfactionReason ?? null,
          dissatisfactionNote: input.dissatisfactionNote?.trim() || null,
          comment: input.comment ?? null,
          idempotencyKey: input.idempotencyKey,
          at,
        })

        let finalGrievance = existing
        if (input.decision === 'CONFIRM') {
          const closePermit = canCloseWithCurrentPolicy({
            policy: currentPolicy,
            actorIsSystem: false,
            isCitizenConfirm: true,
            isAuthorizedHuman: false,
            hasClosureReason: false,
          })
          if (closePermit.allowed && existing.status === 'RESOLVED') {
            const closed = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
              status: 'CLOSED',
              updatedAt: at,
            })
            if (!closed) throw new DomainError('CONFLICT', 'Concurrent update detected')
            finalGrievance = closed
            await emitTransitionEffects(tx, caller, {
              grievance: closed,
              previousStatus: existing.status,
              nextStatus: 'CLOSED',
              reason: 'Citizen confirmed routine resolution',
              resolutionVersion: input.resolutionVersion,
              at,
            })
          }
          await recordAudit(tx, caller, {
            targetId: grievanceId,
            action: 'grievance.feedback_confirm',
            policyVersion: currentPolicy?.policyVersion ?? existing.policyVersion,
            decisionSummary: closePermit.allowed
              ? `Citizen confirmed resolution v${input.resolutionVersion}; closed`
              : `Citizen confirmed resolution v${input.resolutionVersion}; kept open pending authorized human closure`,
            outcome: 'SUCCEEDED',
            at,
          })
        } else {
          // Legacy X07 callers without a structured Phase 02 outcome preserve the single-reopen contract.
          // Structured Phase 02 feedback outcomes (PARTIALLY_RESOLVED / NOT_RESOLVED) allow controlled
          // per-resolution-version reopening with no arbitrary lifetime cap (duplicate disputes for the
          // same resolutionVersion remain blocked by hasFeedbackDecision above).
          if (!input.outcome && existing.reopenedAt !== null) {
            throw new DomainError('CONFLICT', 'Dispute can reopen a grievance at most once')
          }
          const reopened = await tx.updateGrievanceVersioned(grievanceId, existing.version, {
            status: 'REOPENED',
            reopenedAt: at,
            updatedAt: at,
          })
          if (!reopened) throw new DomainError('CONFLICT', 'Concurrent update detected')
          finalGrievance = reopened
          disputeReopened = true

          const disputeReasonText =
            input.dissatisfactionReason
              ? [
                  input.dissatisfactionReason,
                  input.dissatisfactionNote?.trim() || input.comment?.trim() || '',
                ]
                  .filter(Boolean)
                  .join(': ')
              : (input.comment ?? 'Citizen disputed resolution')

          await emitTransitionEffects(tx, caller, {
            grievance: reopened,
            previousStatus: existing.status,
            nextStatus: 'REOPENED',
            reason: disputeReasonText,
            resolutionVersion: input.resolutionVersion,
            at,
          })
          if (!(await tx.hasOpenReview(grievanceId))) {
            await tx.insertReview({
              reviewId: randomUUID(),
              grievanceId,
              reason: 'DISPUTE',
              at,
            })
          }
          await recordAudit(tx, caller, {
            targetId: grievanceId,
            action: 'grievance.feedback_dispute',
            policyVersion: currentPolicy?.policyVersion ?? existing.policyVersion,
            reason: 'DISPUTE',
            decisionSummary: `Citizen disputed resolution v${input.resolutionVersion}; reopened for review`,
            outcome: 'REVIEW',
            at,
          })
        }

        const dto = toGrievanceDto(finalGrievance)
        await tx.saveIdempotency({
          scope: `feedback:${grievanceId}`,
          callerId: citizenId,
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })

      if (disputeReopened && deps.onDisputeReopened) {
        const escalationReason = input.dissatisfactionReason
          ? [
              input.dissatisfactionReason,
              input.dissatisfactionNote?.trim() || input.comment?.trim() || '',
            ]
              .filter(Boolean)
              .join(': ')
          : (input.comment ?? 'Citizen disputed resolution')
        await deps.onDisputeReopened({
          grievanceId,
          reason: escalationReason,
          requestId: caller.requestId,
          actorId: citizenId,
        })
      }
      return result
    },

    async listReviews(
      caller: HumanCaller,
      input: { cursor?: string | undefined; limit: number },
    ): Promise<{ items: ReviewDto[]; nextCursor: string | null }> {
      assertStaff(caller)
      const cursor = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !cursor) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      return store.listReviews({
        departmentId: caller.principal.profile.departmentId,
        includeUnassigned: canAccessUnassignedQueue(caller.principal),
        isAdmin: caller.principal.profile.role === 'admin',
        cursor,
        limit: input.limit,
      })
    },

    async decideReview(
      caller: HumanCaller,
      reviewId: string,
      input: {
        decision: 'APPROVE' | 'REJECT_RECOMMENDATION'
        reason: string
        expectedVersion: number
        idempotencyKey: string
      },
    ): Promise<ReviewDto> {
      const staff = assertStaff(caller)
      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<ReviewDto>(
          tx,
          `review:${reviewId}`,
          callerId(staff),
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existingReview = await tx.getReviewForUpdate(reviewId)
        if (!existingReview) throw new DomainError('NOT_FOUND', 'Review not found')
        const existingGrievance = await tx.getGrievanceForUpdate(existingReview.grievanceId)
        if (!existingGrievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertStaffMutationAccess(staff, existingGrievance)

        if (existingReview.status !== 'OPEN' || existingReview.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale or already decided review')
        }

        const at = now().toISOString()
        const nextStatus = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED_RECOMMENDATION'
        const updatedReview = await tx.updateReviewVersioned(reviewId, existingReview.version, {
          status: nextStatus,
          reviewerId: staff.principal.profile.userId,
          decisionReason: input.reason,
          updatedAt: at,
        })
        if (!updatedReview) throw new DomainError('CONFLICT', 'Concurrent review update')

        // N01: rejecting an AI recommendation NEVER rejects the grievance itself.
        let latestGrievance = existingGrievance
        if (input.decision === 'REJECT_RECOMMENDATION' && existingGrievance.status !== 'HUMAN_REVIEW') {
          if (isLegalTransition(existingGrievance.status, 'HUMAN_REVIEW')) {
            const moved = await tx.updateGrievanceVersioned(existingGrievance.grievanceId, existingGrievance.version, {
              status: 'HUMAN_REVIEW',
              updatedAt: at,
            })
            if (moved) {
              latestGrievance = moved
              await emitTransitionEffects(tx, staff, {
                grievance: moved,
                previousStatus: existingGrievance.status,
                nextStatus: 'HUMAN_REVIEW',
                reason: input.reason,
                at,
              })
            }
          }
        }

        await recordAudit(tx, staff, {
          targetId: existingGrievance.grievanceId,
          action: `review.${input.decision.toLowerCase()}`,
          policyVersion: existingGrievance.policyVersion,
          reason: existingReview.reason,
          decisionSummary:
            input.decision === 'APPROVE'
              ? 'Reviewer approved recommendation; case remains subject to policy rules'
              : 'Reviewer rejected AI recommendation; grievance preserved in human review',
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = review.parse({
          reviewId: updatedReview.reviewId,
          grievance: toGrievanceDto(latestGrievance),
          reason: updatedReview.reason,
          version: updatedReview.version,
        })
        await tx.saveIdempotency({
          scope: `review:${reviewId}`,
          callerId: callerId(staff),
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async listGrievances(
      caller: HumanCaller,
      input: {
        status?: GrievanceStatus | undefined
        priority?: GrievancePriority | undefined
        departmentId?: string | undefined
        search?: string | undefined
        cursor?: string | undefined
        limit: number
      },
    ): Promise<{ items: GrievanceDto[]; nextCursor: string | null }> {
      const cursor = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !cursor) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const profile = caller.principal.profile
      if (profile.role === 'citizen') {
        const res = await store.listGrievances({
          citizenId: profile.userId,
          status: input.status,
          priority: input.priority,
          filterDepartmentId: input.departmentId,
          search: input.search,
          cursor,
          limit: input.limit,
        })
        return { items: res.items.map(toGrievanceDto), nextCursor: res.nextCursor }
      }
      if (profile.role === 'officer') {
        if (input.departmentId && input.departmentId !== profile.departmentId) {
          throw new DomainError('FORBIDDEN', 'Cannot query another department queue')
        }
        const res = await store.listGrievances({
          departmentId: profile.departmentId,
          includeUnassigned: canAccessUnassignedQueue(caller.principal),
          status: input.status,
          priority: input.priority,
          search: input.search,
          cursor,
          limit: input.limit,
        })
        return { items: res.items.map(toGrievanceDto), nextCursor: res.nextCursor }
      }
      const res = await store.listGrievances({
        status: input.status,
        priority: input.priority,
        filterDepartmentId: input.departmentId,
        search: input.search,
        cursor,
        limit: input.limit,
      })
      return { items: res.items.map(toGrievanceDto), nextCursor: res.nextCursor }
    },

    async getGrievanceForWorkflow(caller: SystemCaller, grievanceId: string) {
      if (caller.kind !== 'system') {
        throw new DomainError('FORBIDDEN', 'Internal workflow authorization required')
      }
      // Operational read only for internal AI_SYSTEM orchestration; never returns identity or citizenId.
      const base = await store.getGrievance(grievanceId, false)
      if (!base) throw new DomainError('NOT_FOUND', 'Grievance not found')
      return {
        grievanceId: base.grievanceId,
        status: base.status,
        version: base.version,
        categoryId: base.categoryId,
        departmentId: base.departmentId,
        location: base.broadLocation,
        summary: base.summary,
        description: base.description,
        policyVersion: base.policyVersion,
      }
    },

    async getWorkOrderForWorkflow(caller: SystemCaller, idempotencyKey: string): Promise<WorkOrder | null> {
      if (caller.kind !== 'system') {
        throw new DomainError('FORBIDDEN', 'Internal workflow authorization required')
      }
      return store.withTransaction(async tx => {
        if (!tx.getWorkOrderByIdempotencyKey) return null
        const found = await tx.getWorkOrderByIdempotencyKey(idempotencyKey)
        if (!found) return null
        return {
          workOrderId: found.workOrderId,
          grievanceId: found.grievanceId,
          action: found.action,
          simulated: true,
          status: found.status,
          receipt: found.receipt,
        }
      })
    },

    async getGrievanceDetail(caller: HumanCaller, grievanceId: string): Promise<GrievanceDetailDto> {
      const base = await store.getGrievance(grievanceId, false)
      if (!base) throw new DomainError('NOT_FOUND', 'Grievance not found')
      assertGrievanceReadAccess(caller, base)

      const identityAllowed = canAccessIdentity(caller.principal, {
        citizenId: base.citizenId,
        departmentId: base.departmentId,
        identityHiding: base.identityHiding,
      })
      const full = identityAllowed ? await store.getGrievance(grievanceId, true) : base
      const isStaff = caller.principal.profile.role === 'officer' || caller.principal.profile.role === 'admin'
      const [routingReceiptRow, resolutions, feedbackRows, latestReview] = await Promise.all([
        store.getLatestRoutingReceipt ? store.getLatestRoutingReceipt(grievanceId) : Promise.resolve(undefined),
        store.listResolutions ? store.listResolutions(grievanceId) : Promise.resolve(undefined),
        store.listFeedback ? store.listFeedback(grievanceId) : Promise.resolve(undefined),
        isStaff && store.getLatestReviewForGrievance ? store.getLatestReviewForGrievance(grievanceId) : Promise.resolve(null),
      ])
      const record = full ?? base
      return toGrievanceDetailDto(record, {
        ...(routingReceiptRow !== undefined ? { routingReceipt: routingReceiptRow } : {}),
        ...(resolutions !== undefined
          ? {
              resolutions: resolutions.map(r => ({
                resolutionVersion: r.resolutionVersion,
                actorKind: r.actorKind,
                receiptId: r.receiptId,
                evidence: r.evidence,
                resolution: r.resolutionText,
                policyVersion: r.policyVersion,
                createdAt: r.createdAt,
              })),
            }
          : {}),
        ...(feedbackRows !== undefined
          ? {
              feedback: feedbackRows.map(f => ({
                feedbackId: f.feedbackId,
                resolutionVersion: f.resolutionVersion,
                decision: f.decision,
                ...(f.outcome !== undefined ? { outcome: f.outcome } : {}),
                ...(f.rating !== undefined ? { rating: f.rating } : {}),
                ...(f.dissatisfactionReason !== undefined ? { dissatisfactionReason: f.dissatisfactionReason } : {}),
                ...(f.dissatisfactionNote !== undefined ? { dissatisfactionNote: f.dissatisfactionNote } : {}),
                comment: f.comment,
                createdAt: f.createdAt,
              })),
            }
          : {}),
        ...(isStaff
          ? {
              staffEvidence: {
                sentiment: record.sentiment,
                confidence: record.confidence,
                policyVersion: record.policyVersion,
                reviewReason: latestReview?.reason ?? null,
                sensitive: record.sensitive,
                identityHiding: record.identityHiding,
                identityProtected: record.identityHiding && !identityAllowed,
              },
            }
          : {}),
      })
    },

    async listTimeline(
      caller: HumanCaller,
      grievanceId: string,
      input: { cursor?: string | undefined; limit: number },
    ): Promise<{ items: GrievanceEventDto[]; nextCursor: string | null }> {
      const base = await store.getGrievance(grievanceId, false)
      if (!base) throw new DomainError('NOT_FOUND', 'Grievance not found')
      assertGrievanceReadAccess(caller, base)
      const cursor = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !cursor) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      return store.listEvents(grievanceId, cursor, input.limit)
    },

    async listNotifications(
      caller: HumanCaller,
      input: { cursor?: string | undefined; limit: number },
    ): Promise<{ items: NotificationDto[]; nextCursor: string | null }> {
      const cursor = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !cursor) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const res = await store.listNotifications(caller.principal.profile.userId, cursor, input.limit)
      return {
        items: res.items.map(n => ({
          notificationId: n.notificationId,
          eventId: n.eventId,
          key: n.key,
          channel: n.channel,
          parameters: n.parameters,
          createdAt: n.createdAt,
          readAt: n.readAt,
          version: n.version,
        })),
        nextCursor: res.nextCursor,
      }
    },

    async markNotificationRead(
      caller: HumanCaller,
      notificationId: string,
      input: { expectedVersion: number; idempotencyKey: string },
    ): Promise<NotificationDto> {
      const userId = caller.principal.profile.userId
      return store.withTransaction(async tx => {
        const idem = await checkIdempotency<NotificationDto>(
          tx,
          `notification_read:${notificationId}`,
          userId,
          input.idempotencyKey,
          input,
        )
        if (idem.hit) return idem.value

        const existing = await tx.getNotificationById(notificationId)
        if (!existing) throw new DomainError('NOT_FOUND', 'Notification not found')
        if (existing.citizenId !== userId) {
          throw new DomainError('FORBIDDEN', 'Cannot modify another user notification')
        }
        const updated = await tx.markNotificationReadVersioned(
          notificationId,
          userId,
          input.expectedVersion,
          now().toISOString(),
        )
        if (!updated) throw new DomainError('CONFLICT', 'Stale notification version')
        const dto: NotificationDto = {
          notificationId: updated.notificationId,
          eventId: updated.eventId,
          key: updated.key,
          channel: updated.channel,
          parameters: updated.parameters,
          createdAt: updated.createdAt,
          readAt: updated.readAt,
          version: updated.version,
        }
        await tx.saveIdempotency({
          scope: `notification_read:${notificationId}`,
          callerId: userId,
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async listAuditLogs(
      caller: HumanCaller,
      input: { cursor?: string | undefined; limit: number },
    ): Promise<{ items: AuditEventDto[]; nextCursor: string | null }> {
      assertStaff(caller)
      const cursor = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !cursor) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      return store.listAuditLogs({
        departmentId: caller.principal.profile.departmentId,
        includeUnassigned: canAccessUnassignedQueue(caller.principal),
        isAdmin: caller.principal.profile.role === 'admin',
        cursor,
        limit: input.limit,
      })
    },
  }
}

export type GrievanceService = ReturnType<typeof createGrievanceService>

export function makeHumanCaller(principal: HumanCaller['principal'], requestId: string): HumanCaller {
  return {
    kind: 'human',
    principal,
    actor: toHumanActor(principal),
    requestId,
  }
}

export function mapErrorCode(err: unknown): ErrorCode {
  return err instanceof DomainError ? err.code : 'INTERNAL'
}
