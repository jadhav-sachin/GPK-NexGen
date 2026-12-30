import { encodeTimeCursor, type PolicyRepository } from '../policy/index.js'
import { resolveDisplaySummary } from './service.js'
import type {
  AuditEventDto,
  AuditListFilters,
  CreateGrievanceRecord,
  FeedbackDecision,
  GrievanceEventDto,
  GrievanceListFilters,
  GrievanceStore,
  GrievanceTx,
  IdempotencyRecord,
  ReviewDto,
  ReviewListFilters,
  StoredGrievance,
  StoredNotification,
  StoredResolution,
  StoredReview,
  StoredWorkOrder,
  UpdateGrievancePatch,
} from './types.js'

type Snapshot = {
  grievances: Map<string, StoredGrievance>
  events: Array<GrievanceEventDto & { actorKind: 'system' | 'human'; actorId: string; reason: string | null }>
  workOrders: Map<string, StoredWorkOrder>
  resolutions: Map<string, StoredResolution>
  feedback: Array<{
    feedbackId: string
    grievanceId: string
    citizenId: string
    resolutionVersion: number
    decision: FeedbackDecision
    outcome?: 'COMPLETELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | null
    rating?: number | null
    dissatisfactionReason?:
      | 'PROBLEM_STILL_EXISTS'
      | 'WORK_INCOMPLETE'
      | 'RECURRED'
      | 'WRONG_LOCATION'
      | 'INCORRECT_INFO'
      | 'EVIDENCE_MISMATCH'
      | 'OTHER'
      | null
    dissatisfactionNote?: string | null
    comment: string | null
    idempotencyKey: string
    at: string
  }>
  reviews: Map<string, StoredReview>
  notifications: Map<string, StoredNotification>
  auditLogs: Array<AuditEventDto & { actorId: string; decisionSummary: string }>
  idempotency: Map<string, IdempotencyRecord>
}

function toDtoGrievance(g: StoredGrievance) {
  return {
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
  }
}

export function createInMemoryGrievanceStore(policyRepo?: PolicyRepository): GrievanceStore {
  let state: Snapshot = {
    grievances: new Map(),
    events: [],
    workOrders: new Map(),
    resolutions: new Map(),
    feedback: [],
    reviews: new Map(),
    notifications: new Map(),
    auditLogs: [],
    idempotency: new Map(),
  }

  function cloneState(src: Snapshot): Snapshot {
    return structuredClone(src)
  }

  return {
    async withTransaction<T>(fn: (tx: GrievanceTx) => Promise<T>): Promise<T> {
      const draft = cloneState(state)
      const tx: GrievanceTx = {
        async getIdempotency(scope, callerId, key) {
          return draft.idempotency.get(`${scope}:${callerId}:${key}`) ?? null
        },
        async saveIdempotency(record) {
          draft.idempotency.set(`${record.scope}:${record.callerId}:${record.idempotencyKey}`, record)
        },
        ...(policyRepo
          ? {
              getCategoryById: (categoryId: string) => policyRepo.getCategoryById(categoryId),
              getDepartmentById: (departmentId: string) => policyRepo.getDepartmentById(departmentId),
            }
          : {}),
        async getGrievanceForUpdate(grievanceId) {
          return draft.grievances.get(grievanceId) ?? null
        },
        async insertGrievance(record: CreateGrievanceRecord) {
          const created: StoredGrievance = {
            ...record,
            sentiment: null,
            confidence: null,
            reopenedAt: null,
            currentResolutionVersion: null,
            resolutionText: null,
            version: 1,
            updatedAt: record.submittedAt,
          }
          draft.grievances.set(created.grievanceId, created)
          return created
        },
        async updateGrievanceVersioned(grievanceId, expectedVersion, patch: UpdateGrievancePatch) {
          const existing = draft.grievances.get(grievanceId)
          if (!existing || existing.version !== expectedVersion) return null
          const updated: StoredGrievance = {
            ...existing,
            ...patch,
            version: existing.version + 1,
          }
          draft.grievances.set(grievanceId, updated)
          return updated
        },
        async insertEvent(event) {
          draft.events.push({ ...event })
          return {
            eventId: event.eventId,
            grievanceId: event.grievanceId,
            previous: event.previous,
            status: event.status,
            at: event.at,
          }
        },
        async getWorkOrderById(workOrderId) {
          return draft.workOrders.get(workOrderId) ?? null
        },
        async getWorkOrderByIdempotencyKey(idempotencyKey) {
          for (const wo of draft.workOrders.values()) {
            if (wo.idempotencyKey === idempotencyKey) return wo
          }
          return null
        },
        async insertWorkOrder(order) {
          const row: StoredWorkOrder = {
            workOrderId: order.workOrderId,
            grievanceId: order.grievanceId,
            action: order.action,
            simulated: true,
            status: order.status,
            receipt: order.receipt,
            dispatchChannel: order.dispatchChannel,
            idempotencyKey: order.idempotencyKey,
          }
          draft.workOrders.set(order.workOrderId, row)
          return row
        },
        async updateWorkOrderStatus(workOrderId, status, receipt) {
          const existing = draft.workOrders.get(workOrderId)
          if (!existing) throw new Error('Work order missing')
          if (existing.status !== 'PENDING') return null
          const next: StoredWorkOrder = { ...existing, status, receipt }
          draft.workOrders.set(workOrderId, next)
          return next
        },
        async insertResolution(resolution) {
          const key = `${resolution.grievanceId}:${resolution.resolutionVersion}`
          if (draft.resolutions.has(key)) throw new Error('Duplicate resolution version')
          draft.resolutions.set(key, resolution)
          const g = draft.grievances.get(resolution.grievanceId)
          if (g) {
            draft.grievances.set(g.grievanceId, {
              ...g,
              resolutionText: resolution.resolutionText,
              resolutionEvidence: resolution.evidence,
              receiptId: resolution.receiptId,
            })
          }
          return resolution
        },
        async hasFeedbackDecision(grievanceId, resolutionVersion, decision) {
          return draft.feedback.some(
            f => f.grievanceId === grievanceId && f.resolutionVersion === resolutionVersion && f.decision === decision,
          )
        },
        async insertFeedback(entry) {
          const dup = draft.feedback.some(
            f =>
              f.idempotencyKey === entry.idempotencyKey ||
              (f.grievanceId === entry.grievanceId &&
                f.resolutionVersion === entry.resolutionVersion &&
                f.decision === entry.decision),
          )
          if (dup) throw new Error('Duplicate feedback')
          draft.feedback.push({ ...entry })
        },
        async getReviewForUpdate(reviewId) {
          return draft.reviews.get(reviewId) ?? null
        },
        async hasOpenReview(grievanceId) {
          return [...draft.reviews.values()].some(r => r.grievanceId === grievanceId && r.status === 'OPEN')
        },
        async insertReview(entry) {
          const created: StoredReview = {
            reviewId: entry.reviewId,
            grievanceId: entry.grievanceId,
            reason: entry.reason,
            status: 'OPEN',
            reviewerId: null,
            decisionReason: null,
            version: 1,
            createdAt: entry.at,
            updatedAt: entry.at,
          }
          draft.reviews.set(created.reviewId, created)
          return created
        },
        async updateReviewVersioned(reviewId, expectedVersion, patch) {
          const existing = draft.reviews.get(reviewId)
          if (!existing || existing.version !== expectedVersion) return null
          const updated: StoredReview = {
            ...existing,
            ...patch,
            version: existing.version + 1,
          }
          draft.reviews.set(reviewId, updated)
          return updated
        },
        async insertNotification(entry) {
          for (const existing of draft.notifications.values()) {
            if (existing.dedupeKey === entry.dedupeKey) return null
          }
          const created: StoredNotification = {
            notificationId: entry.notificationId,
            eventId: entry.eventId,
            key: entry.key,
            channel: 'IN_APP',
            parameters: {
              grievanceId: entry.grievanceId,
              ...(entry.resolutionVersion !== undefined ? { resolutionVersion: entry.resolutionVersion } : {}),
            },
            createdAt: entry.createdAt,
            readAt: null,
            version: 1,
            citizenId: entry.citizenId,
            grievanceId: entry.grievanceId,
            dedupeKey: entry.dedupeKey,
          }
          draft.notifications.set(created.notificationId, created)
          return created
        },
        async markNotificationReadVersioned(notificationId, citizenId, expectedVersion, readAt) {
          const existing = draft.notifications.get(notificationId)
          if (!existing || existing.citizenId !== citizenId || existing.version !== expectedVersion) return null
          const updated: StoredNotification = {
            ...existing,
            readAt: existing.readAt ?? readAt,
            version: existing.version + 1,
          }
          draft.notifications.set(notificationId, updated)
          return updated
        },
        async getNotificationById(notificationId) {
          return draft.notifications.get(notificationId) ?? null
        },
        async insertAuditLog(entry) {
          draft.auditLogs.push({ ...entry })
        },
      }
      const result = await fn(tx)
      state = draft
      return result
    },

    async getGrievance(grievanceId, includeIdentity) {
      const found = state.grievances.get(grievanceId)
      if (!found) return null
      if (includeIdentity) return structuredClone(found)
      const { identity: _ignored, ...rest } = found
      void _ignored
      return structuredClone(rest)
    },

    async listGrievances(filters: GrievanceListFilters) {
      const rows = [...state.grievances.values()]
        .filter(g => {
          if (filters.citizenId && g.citizenId !== filters.citizenId) return false
          if (filters.departmentId !== undefined) {
            if (g.departmentId === null) {
              if (!filters.includeUnassigned) return false
            } else if (g.departmentId !== filters.departmentId) {
              return false
            }
          }
          if (filters.status && g.status !== filters.status) return false
          if (filters.priority && g.priority !== filters.priority) return false
          if (filters.filterDepartmentId && g.departmentId !== filters.filterDepartmentId) return false
          if (filters.search) {
            const q = filters.search.toLowerCase()
            const hay = `${g.reference} ${g.summary ?? ''}`.toLowerCase()
            if (!hay.includes(q)) return false
          }
          return true
        })
        .sort((a, b) => (a.submittedAt === b.submittedAt
          ? b.grievanceId.localeCompare(a.grievanceId)
          : b.submittedAt.localeCompare(a.submittedAt)))
        .filter(g => !filters.cursor ||
          g.submittedAt < filters.cursor.at ||
          (g.submittedAt === filters.cursor.at && g.grievanceId < filters.cursor.id))

      const hasMore = rows.length > filters.limit
      const items = rows.slice(0, filters.limit).map(g => {
        const { identity: _ignored, ...rest } = g
        void _ignored
        return rest
      })
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.submittedAt, last.grievanceId) : null,
      }
    },

    async listEvents(grievanceId, cursor, limit) {
      const rows = state.events
        .filter(e => e.grievanceId === grievanceId)
        .sort((a, b) => (a.at === b.at ? b.eventId.localeCompare(a.eventId) : b.at.localeCompare(a.at)))
        .filter(e => !cursor || e.at < cursor.at || (e.at === cursor.at && e.eventId < cursor.id))
      const hasMore = rows.length > limit
      const items: GrievanceEventDto[] = rows.slice(0, limit).map(e => ({
        eventId: e.eventId,
        grievanceId: e.grievanceId,
        previous: e.previous,
        status: e.status,
        at: e.at,
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor(last.at, last.eventId) : null }
    },

    async getLatestRoutingReceipt(grievanceId) {
      const candidates = [...state.workOrders.values()]
        .filter(
          wo =>
            wo.grievanceId === grievanceId &&
            wo.action === 'ROUTING' &&
            (wo.status === 'SENT' || wo.status === 'COMPLETED') &&
            wo.receipt !== null,
        )
        .sort((a, b) => {
          const cmpAt = b.receipt!.at.localeCompare(a.receipt!.at)
          return cmpAt !== 0 ? cmpAt : b.workOrderId.localeCompare(a.workOrderId)
        })
      const latest = candidates[0]
      if (!latest?.receipt) return null
      return {
        workOrderId: latest.workOrderId,
        receiptId: latest.receipt.receiptId,
        outcome: latest.receipt.outcome,
        at: latest.receipt.at,
        simulated: true,
      }
    },

    async listResolutions(grievanceId) {
      return [...state.resolutions.values()]
        .filter(r => r.grievanceId === grievanceId)
        .sort((a, b) => b.resolutionVersion - a.resolutionVersion)
        .map(r => structuredClone(r))
    },

    async listFeedback(grievanceId) {
      return state.feedback
        .filter(f => f.grievanceId === grievanceId)
        .sort((a, b) => a.at.localeCompare(b.at))
        .map(f => ({
          feedbackId: f.feedbackId,
          grievanceId: f.grievanceId,
          citizenId: f.citizenId,
          resolutionVersion: f.resolutionVersion,
          decision: f.decision,
          outcome: f.outcome ?? null,
          rating: f.rating ?? null,
          dissatisfactionReason: f.dissatisfactionReason ?? null,
          dissatisfactionNote: f.dissatisfactionNote ?? null,
          comment: f.comment,
          idempotencyKey: f.idempotencyKey,
          createdAt: f.at,
        }))
    },

    async getLatestReviewForGrievance(grievanceId) {
      const matches = [...state.reviews.values()]
        .filter(r => r.grievanceId === grievanceId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return matches[0] ? structuredClone(matches[0]) : null
    },

    async listReviews(filters: ReviewListFilters) {
      const rows = [...state.reviews.values()]
        .filter(r => r.status === 'OPEN')
        .map(r => ({ r, g: state.grievances.get(r.grievanceId) }))
        .filter((pair): pair is { r: StoredReview; g: StoredGrievance } => {
          if (!pair.g) return false
          if (filters.isAdmin) return true
          if (pair.g.departmentId === null) return Boolean(filters.includeUnassigned)
          return pair.g.departmentId === filters.departmentId
        })
        .sort((a, b) => (a.r.createdAt === b.r.createdAt
          ? b.r.reviewId.localeCompare(a.r.reviewId)
          : b.r.createdAt.localeCompare(a.r.createdAt)))
        .filter(p => !filters.cursor ||
          p.r.createdAt < filters.cursor.at ||
          (p.r.createdAt === filters.cursor.at && p.r.reviewId < filters.cursor.id))

      const hasMore = rows.length > filters.limit
      const items: ReviewDto[] = rows.slice(0, filters.limit).map(({ r, g }) => ({
        reviewId: r.reviewId,
        grievance: toDtoGrievance(g),
        reason: r.reason,
        version: r.version,
      }))
      const last = rows[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.r.createdAt, last.r.reviewId) : null,
      }
    },

    async listNotifications(citizenId, cursor, limit) {
      const rows = [...state.notifications.values()]
        .filter(n => n.citizenId === citizenId)
        .sort((a, b) => (a.createdAt === b.createdAt
          ? b.notificationId.localeCompare(a.notificationId)
          : b.createdAt.localeCompare(a.createdAt)))
        .filter(n => !cursor ||
          n.createdAt < cursor.at ||
          (n.createdAt === cursor.at && n.notificationId < cursor.id))
      const hasMore = rows.length > limit
      const items = rows.slice(0, limit)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.notificationId) : null,
      }
    },

    async listAuditLogs(filters: AuditListFilters) {
      const rows = state.auditLogs
        .filter(entry => {
          if (filters.isAdmin) return true
          const g = state.grievances.get(entry.targetId)
          if (!g) return false
          if (g.departmentId === null) return Boolean(filters.includeUnassigned)
          return g.departmentId === filters.departmentId
        })
        .sort((a, b) => (a.at === b.at ? b.eventId.localeCompare(a.eventId) : b.at.localeCompare(a.at)))
        .filter(e => !filters.cursor || e.at < filters.cursor.at || (e.at === filters.cursor.at && e.eventId < filters.cursor.id))

      const hasMore = rows.length > filters.limit
      const items: AuditEventDto[] = rows.slice(0, filters.limit).map(e => ({
        eventId: e.eventId,
        requestId: e.requestId,
        runId: e.runId,
        targetId: e.targetId,
        at: e.at,
        actor: e.actor,
        action: e.action,
        model: e.model,
        tool: e.tool,
        confidence: e.confidence,
        policyVersion: e.policyVersion,
        reason: e.reason,
        outcome: e.outcome,
        decisionSummary: e.decisionSummary,
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor(last.at, last.eventId) : null }
    },
  }
}
