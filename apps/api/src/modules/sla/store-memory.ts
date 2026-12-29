import { DomainError, encodeTimeCursor, sanitizeAuditSummary } from '../policy/index.js'
import type { AuditEventDto } from '../grievances/index.js'
import { normalizeBroadLocation } from '../incidents/index.js'
import {
  ACTIVE_SLA_STATUSES,
  ESTIMATE_LABEL,
  type HistoricalCompletionSample,
  type ListAlertsFilter,
  type MonitoredGrievance,
  type SlaEscalationWorkOrder,
  type SlaIdempotencyRecord,
  type SlaStore,
  type SlaTx,
  type StoredSlaAlert,
} from './types.js'

export type MemoryRecurringIncident = {
  readonly incidentId: string
  readonly kind: 'DUPLICATE_CLUSTER' | 'RECURRING_INCIDENT'
  readonly status: 'CANDIDATE' | 'CONFIRMED' | 'REJECTED'
  readonly categoryId: string | null
  readonly broadLocation: string
  readonly createdAt: string
  readonly updatedAt: string
}

export type MemorySlaEvent = {
  readonly eventId: string
  readonly grievanceId: string
  readonly actorKind: 'system' | 'human'
  readonly actorId: string
  readonly previous: MonitoredGrievance['status'] | null
  readonly status: MonitoredGrievance['status']
  readonly reason: string | null
  readonly at: string
}

export type MemorySlaNotification = {
  readonly notificationId: string
  readonly citizenId: string
  readonly grievanceId: string
  readonly eventId: string
  readonly key: string
  readonly dedupeKey: string
  readonly createdAt: string
}

export function createInMemorySlaStore(seed?: {
  grievances?: MonitoredGrievance[]
  historical?: HistoricalCompletionSample[]
  recurringIncidents?: MemoryRecurringIncident[]
}) {
  const grievances = new Map<string, MonitoredGrievance>(
    (seed?.grievances ?? []).map(g => [g.grievanceId, { ...g }]),
  )
  const historical: HistoricalCompletionSample[] = [...(seed?.historical ?? [])]
  const incidents: MemoryRecurringIncident[] = [...(seed?.recurringIncidents ?? [])]
  const alerts = new Map<string, StoredSlaAlert>()
  const alertIdByDedupe = new Map<string, string>()
  const workOrders = new Map<string, SlaEscalationWorkOrder>()
  const workOrderByKey = new Map<string, string>()
  const events: MemorySlaEvent[] = []
  const notifications = new Map<string, MemorySlaNotification>()
  const auditLogs: Array<AuditEventDto & { actorId: string; decisionSummary: string }> = []
  const idempotency = new Map<string, SlaIdempotencyRecord>()
  const heldLocks = new Set<number>()

  let txChain = Promise.resolve()

  function idemKey(scope: string, callerId: string, key: string): string {
    return `${scope}\0${callerId}\0${key}`
  }

  function compareAlertDesc(a: StoredSlaAlert, b: StoredSlaAlert): number {
    if (a.createdAt !== b.createdAt) return b.createdAt.localeCompare(a.createdAt)
    return b.alertId.localeCompare(a.alertId)
  }

  const store: SlaStore & {
    upsertGrievance(g: MonitoredGrievance): void
    addHistorical(samples: readonly HistoricalCompletionSample[]): void
    addIncident(inc: MemoryRecurringIncident): void
    getWorkOrders(): SlaEscalationWorkOrder[]
    getEvents(): MemorySlaEvent[]
    getNotifications(): MemorySlaNotification[]
    getAuditLogs(): Array<AuditEventDto & { actorId: string; decisionSummary: string }>
    getRawGrievance(grievanceId: string): MonitoredGrievance | null
  } = {
    upsertGrievance(g) {
      grievances.set(g.grievanceId, { ...g })
    },
    addHistorical(samples) {
      historical.push(...samples)
    },
    addIncident(inc) {
      incidents.push({ ...inc })
    },
    getWorkOrders() {
      return [...workOrders.values()]
    },
    getEvents() {
      return [...events]
    },
    getNotifications() {
      return [...notifications.values()]
    },
    getAuditLogs() {
      return [...auditLogs]
    },
    getRawGrievance(grievanceId) {
      const g = grievances.get(grievanceId)
      return g ? { ...g } : null
    },

    async withTransaction<T>(fn: (tx: SlaTx) => Promise<T>): Promise<T> {
      let release!: () => void
      const next = new Promise<void>(resolve => {
        release = resolve
      })
      const prev = txChain
      txChain = prev.then(() => next)
      await prev

      // Snapshot maps for rollback semantics if fn throws.
      const gSnap = new Map(grievances)
      const aSnap = new Map(alerts)
      const dSnap = new Map(alertIdByDedupe)
      const wSnap = new Map(workOrders)
      const wkSnap = new Map(workOrderByKey)
      const eLen = events.length
      const nSnap = new Map(notifications)
      const alLen = auditLogs.length
      const iSnap = new Map(idempotency)

      const tx: SlaTx = {
        async getIdempotency(scope, callerId, key) {
          return idempotency.get(idemKey(scope, callerId, key)) ?? null
        },
        async saveIdempotency(record) {
          idempotency.set(idemKey(record.scope, record.callerId, record.idempotencyKey), record)
        },
        async getAlertForUpdate(alertId) {
          const a = alerts.get(alertId)
          return a ? { ...a } : null
        },
        async getAlertByDedupeKeyForUpdate(dedupeKey) {
          const id = alertIdByDedupe.get(dedupeKey)
          if (!id) return null
          const a = alerts.get(id)
          return a ? { ...a } : null
        },
        async insertAlertIfNew(record) {
          const existingId = alertIdByDedupe.get(record.dedupeKey)
          if (existingId) {
            return { created: false, alert: { ...alerts.get(existingId)! } }
          }
          const g = grievances.get(record.grievanceId)
          if (!g) throw new DomainError('NOT_FOUND', 'Grievance not found for alert')
          const stored: StoredSlaAlert = {
            alertId: record.alertId,
            grievanceId: record.grievanceId,
            kind: record.kind,
            status: record.status,
            severity: record.severity,
            heuristicScore: record.heuristicScore,
            estimateLabel: ESTIMATE_LABEL,
            riskFactors: record.riskFactors,
            dedupeKey: record.dedupeKey,
            escalationWorkOrderId: null,
            escalationStatus: record.escalationStatus,
            acknowledgedAt: null,
            acknowledgedBy: null,
            version: 1,
            createdAt: record.at,
            updatedAt: record.at,
            reference: g.reference,
            citizenId: g.citizenId,
            departmentId: g.departmentId,
            identityHiding: g.identityHiding,
          }
          alerts.set(stored.alertId, stored)
          alertIdByDedupe.set(stored.dedupeKey, stored.alertId)
          return { created: true, alert: { ...stored } }
        },
        async updateAlertEscalation({ alertId, escalationWorkOrderId, escalationStatus, receiptId, at }) {
          const existing = alerts.get(alertId)
          if (!existing) return null
          const updated: StoredSlaAlert = {
            ...existing,
            escalationWorkOrderId,
            escalationStatus,
            riskFactors: receiptId
              ? { ...existing.riskFactors, escalationReceiptId: receiptId }
              : existing.riskFactors,
            version: existing.version + 1,
            updatedAt: at,
          }
          alerts.set(alertId, updated)
          return { ...updated }
        },
        async acknowledgeAlertVersioned({ alertId, expectedVersion, acknowledgedBy, acknowledgedAt }) {
          const existing = alerts.get(alertId)
          if (!existing || existing.version !== expectedVersion) return null
          const updated: StoredSlaAlert = {
            ...existing,
            status: 'ACKNOWLEDGED',
            acknowledgedAt,
            acknowledgedBy,
            version: existing.version + 1,
            updatedAt: acknowledgedAt,
          }
          alerts.set(alertId, updated)
          return { ...updated }
        },
        async getGrievanceForUpdate(grievanceId) {
          const g = grievances.get(grievanceId)
          return g ? { ...g } : null
        },
        async updateGrievancePriorityVersioned({ grievanceId, expectedVersion, priority, updatedAt }) {
          const existing = grievances.get(grievanceId)
          if (!existing || existing.version !== expectedVersion) return null
          const updated: MonitoredGrievance = {
            ...existing,
            priority,
            version: existing.version + 1,
            updatedAt,
          }
          grievances.set(grievanceId, updated)
          return { ...updated }
        },
        async getWorkOrderByIdempotencyKey(key) {
          const id = workOrderByKey.get(key)
          if (!id) return null
          const w = workOrders.get(id)
          return w ? { ...w } : null
        },
        async insertEscalationWorkOrder(params) {
          const existingId = workOrderByKey.get(params.idempotencyKey)
          if (existingId) {
            return { ...workOrders.get(existingId)! }
          }
          const order: SlaEscalationWorkOrder = {
            workOrderId: params.workOrderId,
            grievanceId: params.grievanceId,
            status: 'PENDING',
            receiptId: null,
            receiptOutcome: null,
            receiptAt: null,
            idempotencyKey: params.idempotencyKey,
            dispatchChannel: params.dispatchChannel,
          }
          workOrders.set(order.workOrderId, order)
          workOrderByKey.set(order.idempotencyKey, order.workOrderId)
          return { ...order }
        },
        async updateEscalationWorkOrderStatus({ workOrderId, status, receipt }) {
          const existing = workOrders.get(workOrderId)
          if (!existing) return null
          if (existing.status !== 'PENDING') return null
          const updated: SlaEscalationWorkOrder = {
            ...existing,
            status,
            receiptId: receipt?.receiptId ?? null,
            receiptOutcome: receipt?.outcome ?? null,
            receiptAt: receipt?.at ?? null,
          }
          workOrders.set(workOrderId, updated)
          return { ...updated }
        },
        async insertGrievanceEvent(event) {
          events.push({ ...event })
        },
        async insertNotificationIfNew(entry) {
          if (notifications.has(entry.dedupeKey)) return
          notifications.set(entry.dedupeKey, { ...entry })
        },
        async insertAuditLog(entry) {
          auditLogs.push({
            ...entry,
            decisionSummary: sanitizeAuditSummary(entry.decisionSummary),
          })
        },
      }

      try {
        return await fn(tx)
      } catch (error) {
        grievances.clear()
        for (const [k, v] of gSnap) grievances.set(k, v)
        alerts.clear()
        for (const [k, v] of aSnap) alerts.set(k, v)
        alertIdByDedupe.clear()
        for (const [k, v] of dSnap) alertIdByDedupe.set(k, v)
        workOrders.clear()
        for (const [k, v] of wSnap) workOrders.set(k, v)
        workOrderByKey.clear()
        for (const [k, v] of wkSnap) workOrderByKey.set(k, v)
        events.length = eLen
        notifications.clear()
        for (const [k, v] of nSnap) notifications.set(k, v)
        auditLogs.length = alLen
        idempotency.clear()
        for (const [k, v] of iSnap) idempotency.set(k, v)
        throw error
      } finally {
        release()
      }
    },

    async withAdvisoryLock(lockKey, fn) {
      if (heldLocks.has(lockKey)) return { acquired: false }
      heldLocks.add(lockKey)
      try {
        const result = await fn()
        return { acquired: true, result }
      } finally {
        heldLocks.delete(lockKey)
      }
    },

    async getMonitoredGrievance(grievanceId) {
      const g = grievances.get(grievanceId)
      return g ? { ...g } : null
    },

    async listActiveMonitoredGrievances(limit) {
      return [...grievances.values()]
        .filter(g => ACTIVE_SLA_STATUSES.includes(g.status))
        .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.grievanceId.localeCompare(b.grievanceId))
        .slice(0, limit)
        .map(g => ({ ...g }))
    },

    async listHistoricalCompletions(categoryId) {
      if (!categoryId) return []
      return historical.filter(h => h.categoryId === categoryId)
    },

    async countDistinctRecurringIncidents({ categoryId, broadLocation, sinceIso, untilIso }) {
      const normalized = normalizeBroadLocation(broadLocation)
      if (!normalized || !categoryId) return 0
      const sinceMs = Date.parse(sinceIso)
      const untilMs = Date.parse(untilIso)
      const seen = new Set<string>()
      for (const inc of incidents) {
        if (inc.kind !== 'RECURRING_INCIDENT') continue
        if (inc.status === 'REJECTED') continue
        if (inc.categoryId !== categoryId) continue
        if (normalizeBroadLocation(inc.broadLocation) !== normalized) continue
        const createdMs = Date.parse(inc.createdAt)
        const updatedMs = Date.parse(inc.updatedAt)
        if (createdMs <= untilMs && (createdMs >= sinceMs || updatedMs >= sinceMs)) {
          seen.add(inc.incidentId)
        }
      }
      return seen.size
    },

    async getAlert(alertId) {
      const a = alerts.get(alertId)
      return a ? { ...a } : null
    },

    async listAlerts(filter: ListAlertsFilter) {
      const sorted = [...alerts.values()].sort(compareAlertDesc)
      const filtered = filter.cursor
        ? sorted.filter(
            a =>
              a.createdAt < filter.cursor!.at ||
              (a.createdAt === filter.cursor!.at && a.alertId < filter.cursor!.id),
          )
        : sorted
      const hasMore = filtered.length > filter.limit
      const items = filtered.slice(0, filter.limit).map(a => ({ ...a }))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.alertId) : null,
      }
    },
  }

  return store
}
