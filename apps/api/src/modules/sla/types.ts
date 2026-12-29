import type {
  HistoricalDurationStats,
  PrioritySeverity,
  PriorityUnknownField,
  PriorityUrgency,
  SlaAlert,
  SlaAlertKind,
  SlaAlertStatus,
  SlaEscalationStatus,
  SlaRiskFactors,
} from '@nivaran/contracts'
import type {
  AuditEventDto,
  GrievancePriority,
  GrievanceStatus,
  NotificationKey,
} from '../grievances/index.js'
import type { PolicySnapshot } from '../policy/index.js'

export const ESTIMATE_LABEL = 'HEURISTIC_ESTIMATE_NOT_CALIBRATED_PROBABILITY' as const

export const DEFAULT_SLA_SCAN_INTERVAL_MS = 5 * 60 * 1000

export const SLA_ADVISORY_LOCK_KEY = 4815162399

export const ACTIVE_SLA_STATUSES: readonly GrievanceStatus[] = [
  'SUBMITTED',
  'ASSESSING',
  'HUMAN_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'REOPENED',
] as const

export const TERMINAL_SLA_STATUSES: readonly GrievanceStatus[] = ['RESOLVED', 'CLOSED'] as const

export type SlaThresholds = {
  /** Elapsed fraction of [submittedAt, dueAt] that triggers pre-deadline AT_RISK. Default 0.75. */
  readonly elapsedAlertFraction: number
  /** Minimum completed comparable cases before using historical durations/breach rates. Default 5. */
  readonly minComparableSamples: number
  /** Rolling lookback window (days) for distinct recurring incidents. Default 90. */
  readonly recurrenceWindowDays: number
  /** Minimum distinct recurring incidents in window to emit RECURRENCE signal. Default 2. */
  readonly minRecurringIncidents: number
  /** Scheduler scan interval in milliseconds. Default 5 minutes. */
  readonly scanIntervalMs: number
  /** Maximum active grievances evaluated per scan batch. Default 500. */
  readonly maxCasesPerScan: number
}

export const DEFAULT_SLA_THRESHOLDS: SlaThresholds = {
  elapsedAlertFraction: 0.75,
  minComparableSamples: 5,
  recurrenceWindowDays: 90,
  minRecurringIncidents: 2,
  scanIntervalMs: DEFAULT_SLA_SCAN_INTERVAL_MS,
  maxCasesPerScan: 500,
}

export type HolisticPriorityInput = {
  readonly severity?: PrioritySeverity | null | undefined
  readonly urgency?: PriorityUrgency | null | undefined
  readonly affectedPopulation?: number | null | undefined
  readonly categoryDefaultPriority?: GrievancePriority | null | undefined
  /** Accepted strictly so callers/tests can verify sentiment alone never sets priority. */
  readonly sentiment?: string | null | undefined
  /** Accepted strictly so callers/tests can verify duplicate count never infers population. */
  readonly duplicateCount?: number | null | undefined
}

export type MonitoredGrievance = {
  readonly grievanceId: string
  readonly reference: string
  readonly citizenId: string
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly broadLocation: string | null
  readonly priority: GrievancePriority
  readonly status: GrievanceStatus
  readonly identityHiding: boolean
  readonly sensitive: boolean
  readonly policyVersion: string | null
  readonly policySnapshot: PolicySnapshot | null
  readonly dueAt: string | null
  readonly reopenedAt: string | null
  readonly submittedAt: string
  readonly updatedAt: string
  readonly version: number
}

export type HistoricalCompletionSample = {
  readonly categoryId: string
  readonly departmentId: string
  readonly durationHours: number
  readonly slaDays: number
}

export type StoredSlaAlert = {
  readonly alertId: string
  readonly grievanceId: string
  readonly kind: SlaAlertKind
  readonly status: SlaAlertStatus
  readonly severity: GrievancePriority
  readonly heuristicScore: number | null
  readonly estimateLabel: typeof ESTIMATE_LABEL
  readonly riskFactors: SlaRiskFactors
  readonly dedupeKey: string
  readonly escalationWorkOrderId: string | null
  readonly escalationStatus: SlaEscalationStatus
  readonly acknowledgedAt: string | null
  readonly acknowledgedBy: string | null
  readonly version: number
  readonly createdAt: string
  readonly updatedAt: string
  // Hydrated operational fields (never citizen identity PII)
  readonly reference: string
  readonly citizenId: string
  readonly departmentId: string | null
  readonly identityHiding: boolean
}

export type PlannedAlert = {
  readonly kind: SlaAlertKind
  readonly severity: GrievancePriority
  readonly heuristicScore: number | null
  readonly riskFactors: SlaRiskFactors
  readonly dedupeKey: string
  readonly shouldEscalate: boolean
}

export type GrievanceSlaEvaluation = {
  readonly grievanceId: string
  readonly monitoringStopped: boolean
  readonly policyChanged: boolean
  readonly policySlaTightened: boolean
  readonly effectiveDueAt: string | null
  readonly derivedPolicyDueAt: string | null
  readonly estimateLabel: typeof ESTIMATE_LABEL
  readonly historical: HistoricalDurationStats
  readonly distinctRecurringIncidents: number
  readonly priorityUnknowns: PriorityUnknownField[]
  readonly alerts: readonly PlannedAlert[]
}

export type SlaScanResult = {
  readonly skipped: boolean
  readonly skipReason: 'LOCK_HELD' | 'ALREADY_RUNNING' | null
  readonly scannedCount: number
  readonly createdAlertCount: number
  readonly deduplicatedAlertCount: number
  readonly escalationCompletedCount: number
  readonly escalationFailedCount: number
  readonly createdAlerts: readonly SlaAlert[]
  readonly startedAt: string
  readonly finishedAt: string
}

export type SlaIdempotencyRecord = {
  readonly scope: string
  readonly callerId: string
  readonly idempotencyKey: string
  readonly requestHash: string
  readonly statusCode: number
  readonly responseBody: unknown
}

export type ListAlertsFilter = {
  readonly cursor?: { readonly at: string; readonly id: string } | null
  readonly limit: number
}

export type SlaEscalationWorkOrder = {
  readonly workOrderId: string
  readonly grievanceId: string
  readonly status: 'PENDING' | 'SENT' | 'COMPLETED' | 'FAILED'
  readonly receiptId: string | null
  readonly receiptOutcome: string | null
  readonly receiptAt: string | null
  readonly idempotencyKey: string
  readonly dispatchChannel: string
}

export interface SlaTx {
  getIdempotency(scope: string, callerId: string, key: string): Promise<SlaIdempotencyRecord | null>
  saveIdempotency(record: SlaIdempotencyRecord): Promise<void>

  getAlertForUpdate(alertId: string): Promise<StoredSlaAlert | null>
  getAlertByDedupeKeyForUpdate(dedupeKey: string): Promise<StoredSlaAlert | null>
  insertAlertIfNew(record: {
    readonly alertId: string
    readonly grievanceId: string
    readonly kind: SlaAlertKind
    readonly status: SlaAlertStatus
    readonly severity: GrievancePriority
    readonly heuristicScore: number | null
    readonly riskFactors: SlaRiskFactors
    readonly dedupeKey: string
    readonly escalationStatus: SlaEscalationStatus
    readonly at: string
  }): Promise<{ readonly created: boolean; readonly alert: StoredSlaAlert }>

  updateAlertEscalation(params: {
    readonly alertId: string
    readonly escalationWorkOrderId: string | null
    readonly escalationStatus: SlaEscalationStatus
    readonly receiptId: string | null
    readonly at: string
  }): Promise<StoredSlaAlert | null>

  acknowledgeAlertVersioned(params: {
    readonly alertId: string
    readonly expectedVersion: number
    readonly acknowledgedBy: string
    readonly acknowledgedAt: string
  }): Promise<StoredSlaAlert | null>

  getGrievanceForUpdate(grievanceId: string): Promise<MonitoredGrievance | null>
  updateGrievancePriorityVersioned(params: {
    readonly grievanceId: string
    readonly expectedVersion: number
    readonly priority: GrievancePriority
    readonly updatedAt: string
  }): Promise<MonitoredGrievance | null>

  getWorkOrderByIdempotencyKey(idempotencyKey: string): Promise<SlaEscalationWorkOrder | null>
  insertEscalationWorkOrder(params: {
    readonly workOrderId: string
    readonly grievanceId: string
    readonly dispatchChannel: string
    readonly idempotencyKey: string
    readonly at: string
  }): Promise<SlaEscalationWorkOrder>
  updateEscalationWorkOrderStatus(params: {
    readonly workOrderId: string
    readonly status: 'SENT' | 'COMPLETED' | 'FAILED'
    readonly receipt: { readonly receiptId: string; readonly outcome: string; readonly at: string } | null
    readonly at: string
  }): Promise<SlaEscalationWorkOrder | null>

  insertGrievanceEvent(event: {
    readonly eventId: string
    readonly grievanceId: string
    readonly actorKind: 'system' | 'human'
    readonly actorId: string
    readonly previous: GrievanceStatus | null
    readonly status: GrievanceStatus
    readonly reason: string | null
    readonly at: string
  }): Promise<void>

  insertNotificationIfNew(entry: {
    readonly notificationId: string
    readonly citizenId: string
    readonly grievanceId: string
    readonly eventId: string
    readonly key: NotificationKey
    readonly dedupeKey: string
    readonly createdAt: string
  }): Promise<void>

  insertAuditLog(entry: AuditEventDto & { readonly actorId: string; readonly decisionSummary: string }): Promise<void>
}

export interface SlaStore {
  withTransaction<T>(fn: (tx: SlaTx) => Promise<T>): Promise<T>
  withAdvisoryLock<T>(
    lockKey: number,
    fn: () => Promise<T>,
  ): Promise<{ readonly acquired: true; readonly result: T } | { readonly acquired: false }>

  getMonitoredGrievance(grievanceId: string): Promise<MonitoredGrievance | null>
  listActiveMonitoredGrievances(limit: number): Promise<MonitoredGrievance[]>
  listHistoricalCompletions(categoryId: string | null): Promise<HistoricalCompletionSample[]>
  countDistinctRecurringIncidents(params: {
    readonly categoryId: string | null
    readonly broadLocation: string | null
    readonly sinceIso: string
    readonly untilIso: string
  }): Promise<number>

  getAlert(alertId: string): Promise<StoredSlaAlert | null>
  listAlerts(filter: ListAlertsFilter): Promise<{
    readonly items: StoredSlaAlert[]
    readonly nextCursor: string | null
  }>
}
