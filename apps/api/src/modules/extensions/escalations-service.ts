import { randomUUID } from 'node:crypto'
import { escalationState as escalationStateSchema, type EscalationLevel, type EscalationState, type EscalationTrigger } from '@nivaran/contracts'
import { AI_SYSTEM_ACTOR, canAccessGrievance } from '../auth/index.js'
import type { SimulatedDispatchAdapter } from '../dispatch/index.js'
import type { DomainCaller, HumanCaller, StoredGrievance } from '../grievances/index.js'
import { DomainError, hashRequestPayload, sanitizeAuditSummary, type PolicyRepository } from '../policy/index.js'
import { deterministicUuidFromKey } from '../sla/index.js'
import type { ExtensionStore, StoredEscalationEvent, StoredEscalationRecord } from './types.js'

export const DEFAULT_ESCALATION_WINDOWS_HOURS = {
  SUPERVISOR: 24,
  SENIOR_OFFICER: 12,
} as const

function ownerLabelForLevel(level: EscalationLevel, departmentId: string | null): string {
  const dept = departmentId ?? 'CENTRAL'
  switch (level) {
    case 'DUTY_OFFICER':
      return `Duty Officer (${dept})`
    case 'SUPERVISOR':
      return `Supervisor (${dept})`
    case 'SENIOR_OFFICER':
      return `Senior Officer (${dept})`
  }
}

function nextLevelOf(level: EscalationLevel): EscalationLevel | null {
  switch (level) {
    case 'DUTY_OFFICER':
      return 'SUPERVISOR'
    case 'SUPERVISOR':
      return 'SENIOR_OFFICER'
    case 'SENIOR_OFFICER':
      return null
  }
}

function resolveWindowHours(
  grievance: StoredGrievance,
  targetLevel: 'SUPERVISOR' | 'SENIOR_OFFICER',
  defaults: { readonly SUPERVISOR: number; readonly SENIOR_OFFICER: number },
  liveHours?: { readonly supervisorHours: number; readonly seniorHours: number } | null,
): number {
  if (liveHours) {
    const val = targetLevel === 'SUPERVISOR' ? liveHours.supervisorHours : liveHours.seniorHours
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val
    }
  }
  const snapshot = grievance.policySnapshot as Record<string, unknown> | null
  if (snapshot && typeof snapshot === 'object') {
    const escObj = snapshot.escalationHours as Record<string, unknown> | undefined
    if (escObj && typeof escObj === 'object') {
      const val = targetLevel === 'SUPERVISOR' ? escObj.supervisorHours : escObj.seniorHours
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        return val
      }
    }
    const escHours = snapshot.escalation_hours
    if (typeof escHours === 'string') {
      const parts = escHours.split('|').map(s => Number(s.trim()))
      const idx = targetLevel === 'SUPERVISOR' ? 0 : 1
      const val = parts[idx]
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        return val
      }
    }
    const key = targetLevel === 'SUPERVISOR' ? 'supervisorEscalationHours' : 'seniorEscalationHours'
    const val = snapshot[key]
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val
    }
  }
  return defaults[targetLevel]
}

function toEscalationStateDto(
  grievance: StoredGrievance,
  record: StoredEscalationRecord | null,
  events: readonly StoredEscalationEvent[],
): EscalationState {
  const level = record?.currentLevel ?? 'DUTY_OFFICER'
  return escalationStateSchema.parse({
    grievanceId: grievance.grievanceId,
    currentLevel: level,
    currentOwnerRole: record?.currentOwnerRole ?? level,
    currentOwnerLabel: record?.currentOwnerLabel ?? ownerLabelForLevel(level, grievance.departmentId),
    currentOwnerUserId: record?.currentOwnerUserId ?? null,
    nextDeadlineAt: record?.nextDeadlineAt ?? grievance.dueAt,
    disputeReopenCount: record?.disputeReopenCount ?? (grievance.reopenedAt ? 1 : 0),
    requiresHumanIntervention: record?.requiresHumanIntervention ?? false,
    humanInterventionReason: record?.humanInterventionReason ?? null,
    originalDueAt: grievance.dueAt,
    originalSubmittedAt: grievance.submittedAt,
    escalationHistory: events.map(ev => ({
      eventId: ev.eventId,
      grievanceId: ev.grievanceId,
      level: ev.level,
      trigger: ev.trigger,
      ownerRole: ev.ownerRole,
      ownerLabel: ev.ownerLabel,
      ownerUserId: ev.ownerUserId ?? null,
      deadlineAt: ev.deadlineAt,
      workOrderId: ev.workOrderId,
      receiptId: ev.receiptId,
      simulated: true as const,
      reason: ev.reason,
      createdAt: ev.createdAt,
    })),
    version: record?.version ?? 1,
    updatedAt: record?.updatedAt ?? grievance.updatedAt,
  })
}

export function createEscalationsService(deps: {
  readonly store: ExtensionStore
  readonly policies: PolicyRepository
  readonly dispatchAdapter: SimulatedDispatchAdapter
  readonly now?: () => Date
  readonly defaultWindowsHours?: { readonly SUPERVISOR: number; readonly SENIOR_OFFICER: number }
  readonly resolveDepartmentOfficer?: (
    departmentId: string,
    level: EscalationLevel,
  ) => Promise<{ readonly userId: string; readonly displayName?: string | null } | null>
}) {
  const { store, policies, dispatchAdapter, resolveDepartmentOfficer } = deps
  const now = deps.now ?? (() => new Date())
  const defaultWindows = deps.defaultWindowsHours ?? DEFAULT_ESCALATION_WINDOWS_HOURS

  async function advanceEscalation(params: {
    readonly grievanceId: string
    readonly trigger: EscalationTrigger
    readonly reason: string
    readonly requestId: string
    readonly callerActor: 'AI_SYSTEM' | 'officer' | 'admin' | 'citizen'
    readonly callerId: string
    readonly isDisputeReopen?: boolean
  }): Promise<EscalationState> {
    const { grievanceId, trigger, reason, requestId, callerActor, callerId, isDisputeReopen } = params

    // Phase 1: determine whether escalation or senior intervention is needed and reserve a work order.
    const plan = await store.withTransaction(async tx => {
      const grievance = await tx.getGrievanceForUpdate(grievanceId)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')

      const current = await tx.getEscalationForUpdate(grievanceId)
      const events = await tx.listEscalationEvents(grievanceId)
      const currentLevel: EscalationLevel = current?.currentLevel ?? 'DUTY_OFFICER'
      const currentDeadline = current?.nextDeadlineAt ?? grievance.dueAt
      const currentDisputeCount = current?.disputeReopenCount ?? (grievance.reopenedAt ? 1 : 0)
      const atDate = now()
      const atIso = atDate.toISOString()

      // If already flagged for senior human intervention, never auto-escalate further.
      if (current?.requiresHumanIntervention) {
        return { kind: 'NOOP' as const, grievance, record: current, events }
      }

      // For MISSED_DEADLINE or MANUAL_CHECK, verify deadline has actually passed unless trigger is DISPUTE.
      const deadlinePassed = currentDeadline !== null && Date.parse(currentDeadline) <= atDate.getTime()
      if (trigger !== 'DISPUTE' && !deadlinePassed) {
        if (!current) {
          const initial = await tx.upsertEscalation({
            grievanceId,
            currentLevel: 'DUTY_OFFICER',
            currentOwnerRole: 'DUTY_OFFICER',
            currentOwnerLabel: ownerLabelForLevel('DUTY_OFFICER', grievance.departmentId),
            nextDeadlineAt: currentDeadline,
            disputeReopenCount: currentDisputeCount,
            requiresHumanIntervention: false,
            humanInterventionReason: null,
            version: 1,
            updatedAt: atIso,
          })
          return { kind: 'NOOP' as const, grievance, record: initial, events }
        }
        return { kind: 'NOOP' as const, grievance, record: current, events }
      }

      // Senior-level timeout -> requires human intervention.
      if (currentLevel === 'SENIOR_OFFICER') {
        const interventionReason =
          reason.trim() || 'Senior-level escalation deadline timed out; human intervention required'
        const updated = await tx.upsertEscalation({
          grievanceId,
          currentLevel: 'SENIOR_OFFICER',
          currentOwnerRole: 'SENIOR_OFFICER',
          currentOwnerLabel: ownerLabelForLevel('SENIOR_OFFICER', grievance.departmentId),
          nextDeadlineAt: currentDeadline,
          disputeReopenCount: isDisputeReopen ? 1 : currentDisputeCount,
          requiresHumanIntervention: true,
          humanInterventionReason: interventionReason,
          version: (current?.version ?? 0) + 1,
          updatedAt: atIso,
        })

        const dedupeKey = `senior_intervention:${grievanceId}`
        const { event } = await tx.insertEscalationEventIfNew({
          eventId: randomUUID(),
          grievanceId,
          level: 'SENIOR_OFFICER',
          trigger,
          ownerRole: 'SENIOR_OFFICER',
          ownerLabel: ownerLabelForLevel('SENIOR_OFFICER', grievance.departmentId),
          deadlineAt: currentDeadline,
          workOrderId: null,
          receiptId: null,
          simulated: true,
          reason: interventionReason,
          dedupeKey,
          createdAt: atIso,
        })

        if (!(await tx.hasOpenReview(grievanceId))) {
          await tx.insertReview({
            reviewId: randomUUID(),
            grievanceId,
            reason: 'DISPUTE',
            at: atIso,
          })
        }

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId,
          runId: null,
          targetId: grievanceId,
          actor: 'AI_SYSTEM',
          actorId: AI_SYSTEM_ACTOR.actorId,
          action: 'escalation.senior_intervention',
          model: null,
          tool: 'create_escalation',
          confidence: null,
          policyVersion: grievance.policyVersion,
          reason: 'DISPUTE',
          decisionSummary: sanitizeAuditSummary(
            `Senior-level timeout on grievance ${grievance.reference}; flagged for mandatory human intervention`,
          ),
          outcome: 'REVIEW',
          at: atIso,
        })

        const allEvents = events.some(e => e.eventId === event.eventId) ? events : [...events, event]
        return { kind: 'NOOP' as const, grievance, record: updated, events: allEvents }
      }

      const nextLevel = nextLevelOf(currentLevel)!
      const dedupeKey = `escalation:${grievanceId}:${nextLevel}:${trigger}`
      if (events.some(e => e.dedupeKey === dedupeKey)) {
        return { kind: 'NOOP' as const, grievance, record: current, events }
      }

      const liveHours = tx.getLiveEscalationHours ? await tx.getLiveEscalationHours(grievanceId) : null
      const windowHours = resolveWindowHours(
        grievance,
        nextLevel as 'SUPERVISOR' | 'SENIOR_OFFICER',
        defaultWindows,
        liveHours,
      )
      const nextDeadlineAt = new Date(atDate.getTime() + windowHours * 3_600_000).toISOString()
      const workOrderIdemKey = deterministicUuidFromKey(`x07_esc:${dedupeKey}`)
      const dept = grievance.departmentId ? await policies.getDepartmentById(grievance.departmentId) : null
      const dispatchChannel = dept?.contactChannel ?? 'internal_mock_dispatch'

      const workOrder = await tx.insertEscalationWorkOrder({
        workOrderId: randomUUID(),
        grievanceId,
        dispatchChannel,
        idempotencyKey: workOrderIdemKey,
        at: atIso,
      })

      return {
        kind: 'DISPATCH' as const,
        grievance,
        current,
        nextLevel,
        nextDeadlineAt,
        dedupeKey,
        workOrder,
        dispatchChannel,
        windowHours,
        disputeReopenCount: isDisputeReopen ? 1 : currentDisputeCount,
      }
    })

    if (plan.kind === 'NOOP') {
      return toEscalationStateDto(plan.grievance, plan.record, plan.events)
    }

    // Phase 2: simulated dispatch outside DB transaction.
    const dispatchResult = await dispatchAdapter.dispatch({
      workOrderId: plan.workOrder.workOrderId,
      grievanceId,
      action: 'ESCALATION',
      dispatchChannel: plan.dispatchChannel,
    })

    const resolvedOwner =
      resolveDepartmentOfficer && plan.grievance.departmentId
        ? await resolveDepartmentOfficer(plan.grievance.departmentId, plan.nextLevel)
        : undefined

    // Phase 3: persist escalation state, receipt, notification, event, and audit.
    return store.withTransaction(async tx => {
      const atIso = now().toISOString()
      const receipt =
        dispatchResult.status === 'COMPLETED'
          ? { receiptId: dispatchResult.receiptId, outcome: dispatchResult.outcome, at: dispatchResult.at }
          : null

      await tx.updateWorkOrderStatus({
        workOrderId: plan.workOrder.workOrderId,
        status: dispatchResult.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
        receipt,
        at: atIso,
      })

      const ownerUserId = resolvedOwner?.userId ?? null
      const ownerLabel = resolvedOwner?.displayName?.trim()
        ? `${resolvedOwner.displayName.trim()} (${plan.nextLevel})`
        : ownerLabelForLevel(plan.nextLevel, plan.grievance.departmentId)
      const missingOwnerFallback = resolvedOwner === null
      const updatedRecord = await tx.upsertEscalation({
        grievanceId,
        currentLevel: plan.nextLevel,
        currentOwnerRole: plan.nextLevel,
        currentOwnerLabel: ownerLabel,
        currentOwnerUserId: ownerUserId,
        nextDeadlineAt: plan.nextDeadlineAt,
        disputeReopenCount: plan.disputeReopenCount,
        requiresHumanIntervention: missingOwnerFallback,
        humanInterventionReason: missingOwnerFallback
          ? `No active ${plan.nextLevel} mapped for ${plan.grievance.departmentId}; routed to central administration`
          : null,
        version: (plan.current?.version ?? 0) + 1,
        updatedAt: atIso,
      })

      const eventReason = `${reason.trim()} (Window: ${plan.windowHours}h; Owner: ${ownerLabel})`
      await tx.insertEscalationEventIfNew({
        eventId: randomUUID(),
        grievanceId,
        level: plan.nextLevel,
        trigger,
        ownerRole: plan.nextLevel,
        ownerLabel,
        ownerUserId,
        deadlineAt: plan.nextDeadlineAt,
        workOrderId: plan.workOrder.workOrderId,
        receiptId: receipt?.receiptId ?? null,
        simulated: true,
        reason: eventReason,
        dedupeKey: plan.dedupeKey,
        createdAt: atIso,
      })

      const grievanceEventId = randomUUID()
      await tx.insertGrievanceEvent({
        eventId: grievanceEventId,
        grievanceId,
        actorKind: callerActor === 'AI_SYSTEM' ? 'system' : 'human',
        actorId: callerId,
        previous: plan.grievance.status,
        status: plan.grievance.status,
        reason: `Escalated to ${ownerLabel} (${trigger})`,
        at: atIso,
      })

      await tx.insertNotificationIfNew({
        notificationId: randomUUID(),
        citizenId: plan.grievance.citizenId,
        grievanceId,
        eventId: grievanceEventId,
        key: 'grievance.escalated',
        dedupeKey: `grievance.escalated:${plan.dedupeKey}`,
        createdAt: atIso,
      })

      await tx.insertAuditLog({
        eventId: randomUUID(),
        requestId,
        runId: null,
        targetId: grievanceId,
        actor: callerActor,
        actorId: callerId,
        action: 'escalation.advance',
        model: null,
        tool: 'create_escalation',
        confidence: null,
        policyVersion: plan.grievance.policyVersion,
        reason: trigger === 'DISPUTE' ? 'DISPUTE' : null,
        decisionSummary: sanitizeAuditSummary(
          `Escalated grievance ${plan.grievance.reference} to ${plan.nextLevel} (${ownerLabel}), next deadline ${plan.nextDeadlineAt}, receipt ${receipt?.receiptId ?? 'FAILED'}`,
        ),
        outcome: dispatchResult.status === 'COMPLETED' ? 'SUCCEEDED' : 'FAILED',
        at: atIso,
      })

      const allEvents = await tx.listEscalationEvents(grievanceId)
      return toEscalationStateDto(plan.grievance, updatedRecord, allEvents)
    })
  }

  return {
    async getEscalationState(caller: HumanCaller, grievanceId: string): Promise<EscalationState> {
      const { grievance, escalation, events } = await store.getEscalationState(grievanceId)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
      if (
        !canAccessGrievance(caller.principal, {
          citizenId: grievance.citizenId,
          departmentId: grievance.departmentId,
          identityHiding: grievance.identityHiding,
        })
      ) {
        throw new DomainError('FORBIDDEN', 'Not authorized to view escalation state')
      }
      return toEscalationStateDto(grievance, escalation, events)
    },

    async handleDisputeReopened(input: {
      readonly grievanceId: string
      readonly reason: string
      readonly requestId: string
      readonly actorId: string
    }): Promise<EscalationState> {
      return advanceEscalation({
        grievanceId: input.grievanceId,
        trigger: 'DISPUTE',
        reason: input.reason || 'Citizen disputed resolution',
        requestId: input.requestId,
        callerActor: 'citizen',
        callerId: input.actorId,
        isDisputeReopen: true,
      })
    },

    async checkEscalation(
      caller: DomainCaller,
      grievanceId: string,
      input: { readonly idempotencyKey: string; readonly reason?: string | undefined },
    ): Promise<EscalationState> {
      if (caller.kind === 'human') {
        const role = caller.principal.profile.role
        if (role !== 'officer' && role !== 'admin') {
          throw new DomainError('FORBIDDEN', 'Only authorized staff can trigger escalation checks')
        }
      }
      const cId = caller.kind === 'system' ? AI_SYSTEM_ACTOR.actorId : caller.principal.profile.userId
      const scope = `escalation_check:${grievanceId}`
      const requestHash = hashRequestPayload({ reason: input.reason ?? null })

      const cached = await store.withTransaction(async tx => {
        const existing = await tx.getIdempotency(scope, cId, input.idempotencyKey)
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return escalationStateSchema.parse(existing.responseBody)
        }
        const g = await tx.getGrievance(grievanceId)
        if (!g) throw new DomainError('NOT_FOUND', 'Grievance not found')
        if (
          caller.kind === 'human' &&
          !canAccessGrievance(caller.principal, {
            citizenId: g.citizenId,
            departmentId: g.departmentId,
            identityHiding: g.identityHiding,
          })
        ) {
          throw new DomainError('FORBIDDEN', 'Not authorized to escalate this grievance')
        }
        return null
      })
      if (cached) return cached

      const state = await advanceEscalation({
        grievanceId,
        trigger: 'MISSED_DEADLINE',
        reason: input.reason?.trim() || 'Missed escalation deadline detected',
        requestId: caller.requestId,
        callerActor: caller.kind === 'system' ? 'AI_SYSTEM' : caller.principal.profile.role,
        callerId: cId,
      })

      await store.withTransaction(async tx => {
        await tx.saveIdempotency({
          scope,
          callerId: cId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: state,
        })
      })
      return state
    },
  }
}

export type EscalationsService = ReturnType<typeof createEscalationsService>
