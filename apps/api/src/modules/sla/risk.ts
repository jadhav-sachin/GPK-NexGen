import { createHash } from 'node:crypto'
import {
  historicalDurationStats,
  slaRiskFactors,
  type HistoricalDurationStats,
  type PriorityUnknownField,
  type SlaRiskBasis,
} from '@nivaran/contracts'
import type { GrievancePriority } from '../grievances/index.js'
import type { CategoryPolicy } from '../policy/index.js'
import { normalizeBroadLocation } from '../incidents/index.js'
import { derivePolicyDeadline } from './priority.js'
import {
  DEFAULT_SLA_THRESHOLDS,
  ESTIMATE_LABEL,
  TERMINAL_SLA_STATUSES,
  type GrievanceSlaEvaluation,
  type HistoricalCompletionSample,
  type MonitoredGrievance,
  type PlannedAlert,
  type SlaThresholds,
} from './types.js'

const MS_PER_HOUR = 3_600_000
const MS_PER_DAY = 24 * MS_PER_HOUR

export const SELECTION_BIAS_DISCLOSURE =
  'Heuristic estimate from completed cases only (completed-case selection bias; excludes open/censored cases). Not a calibrated probability.'

export function resolveSlaThresholds(overrides?: Partial<SlaThresholds>): SlaThresholds {
  return {
    elapsedAlertFraction: overrides?.elapsedAlertFraction ?? DEFAULT_SLA_THRESHOLDS.elapsedAlertFraction,
    minComparableSamples: overrides?.minComparableSamples ?? DEFAULT_SLA_THRESHOLDS.minComparableSamples,
    recurrenceWindowDays: overrides?.recurrenceWindowDays ?? DEFAULT_SLA_THRESHOLDS.recurrenceWindowDays,
    minRecurringIncidents: overrides?.minRecurringIncidents ?? DEFAULT_SLA_THRESHOLDS.minRecurringIncidents,
    scanIntervalMs: overrides?.scanIntervalMs ?? DEFAULT_SLA_THRESHOLDS.scanIntervalMs,
    maxCasesPerScan: overrides?.maxCasesPerScan ?? DEFAULT_SLA_THRESHOLDS.maxCasesPerScan,
  }
}

/**
 * Produces a stable RFC 4122 v5-shaped UUID from any logical dedupe key so
 * `work_orders.idempotency_key` (uuid UNIQUE) prevents duplicate escalations across retries/restarts.
 */
export function deterministicUuidFromKey(key: string): string {
  const hash = createHash('sha256').update(key, 'utf8').digest()
  const bytes = Buffer.from(hash.subarray(0, 16))
  // Set version nibble to 5 and RFC 4122 variant bits (10xx).
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]!
  const idx = (sorted.length - 1) * p
  const lower = Math.floor(idx)
  const upper = Math.ceil(idx)
  if (lower === upper) return sorted[lower]!
  const weight = idx - lower
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight
}

export function computeHistoricalDurationStats(
  samples: readonly HistoricalCompletionSample[],
  currentAgeHours: number,
  minRequiredSamples: number,
): HistoricalDurationStats {
  const valid = samples.filter(
    s =>
      Number.isFinite(s.durationHours) &&
      s.durationHours >= 0 &&
      Number.isFinite(s.slaDays) &&
      s.slaDays > 0,
  )
  const sampleSize = valid.length
  const insufficientData = sampleSize < minRequiredSamples

  if (insufficientData) {
    return historicalDurationStats.parse({
      sampleSize,
      eligibleLongerSampleSize: valid.filter(s => s.durationHours > currentAgeHours).length,
      minRequiredSamples,
      insufficientData: true,
      medianDurationHours: null,
      p75DurationHours: null,
      medianRemainingHours: null,
      breachCount: valid.filter(s => s.durationHours > s.slaDays * 24).length,
      breachRateHeuristic: null,
      selectionBiasDisclosure: SELECTION_BIAS_DISCLOSURE,
    })
  }

  const durations = valid.map(s => s.durationHours).sort((a, b) => a - b)
  const breachCount = valid.filter(s => s.durationHours > s.slaDays * 24).length
  const breachRateHeuristic = round(breachCount / sampleSize)

  // Per architecture.md: completed cases with duration greater than current age; subtract current age.
  const eligibleLonger = durations.filter(d => d > currentAgeHours)
  const medianRemainingHours =
    eligibleLonger.length >= minRequiredSamples
      ? round(Math.max(0, quantile(eligibleLonger, 0.5) - currentAgeHours), 2)
      : null

  return historicalDurationStats.parse({
    sampleSize,
    eligibleLongerSampleSize: eligibleLonger.length,
    minRequiredSamples,
    insufficientData: false,
    medianDurationHours: round(quantile(durations, 0.5), 2),
    p75DurationHours: round(quantile(durations, 0.75), 2),
    medianRemainingHours,
    breachCount,
    breachRateHeuristic,
    selectionBiasDisclosure: SELECTION_BIAS_DISCLOSURE,
  })
}

function elevateSeverity(base: GrievancePriority, kind: 'AT_RISK' | 'OVERDUE' | 'RECURRENCE'): GrievancePriority {
  if (kind === 'OVERDUE') {
    return base === 'CRITICAL' ? 'CRITICAL' : 'HIGH'
  }
  return base
}

function computeHeuristicScore(params: {
  readonly isOverdue: boolean
  readonly elapsedFraction: number | null
  readonly historical: HistoricalDurationStats
  readonly distinctRecurringIncidents: number
  readonly minRecurringIncidents: number
  readonly reopened: boolean
}): number | null {
  if (params.isOverdue) return 1
  if (params.elapsedFraction === null && params.historical.insufficientData) {
    return null
  }
  let score = 0
  if (params.elapsedFraction !== null) {
    // 0.60 weight from elapsed deadline fraction (capped at 0.99 prior to overdue boundary).
    score += Math.min(0.99, Math.max(0, params.elapsedFraction)) * 0.6
  }
  if (!params.historical.insufficientData && params.historical.breachRateHeuristic !== null) {
    // 0.25 weight from comparable historical breach rate (heuristic, not calibrated).
    score += params.historical.breachRateHeuristic * 0.25
  }
  if (params.distinctRecurringIncidents >= params.minRecurringIncidents) {
    score += 0.1
  }
  if (params.reopened) {
    score += 0.05
  }
  return round(Math.max(0, Math.min(0.99, score)), 4)
}

export function buildDedupeKey(params: {
  readonly kind: 'AT_RISK' | 'OVERDUE' | 'RECURRENCE'
  readonly grievanceId: string
  readonly effectiveDueAt: string | null
  readonly categoryId: string | null
  readonly broadLocation: string | null
  readonly nowMs: number
  readonly recurrenceWindowDays: number
}): string {
  if (params.kind === 'OVERDUE') {
    return `sla:overdue:${params.grievanceId}:${params.effectiveDueAt ?? 'unknown'}`
  }
  if (params.kind === 'AT_RISK') {
    return `sla:at_risk:${params.grievanceId}:${params.effectiveDueAt ?? 'unknown'}`
  }
  const loc = normalizeBroadLocation(params.broadLocation) ?? 'unknown'
  const bucket = Math.floor(params.nowMs / (params.recurrenceWindowDays * MS_PER_DAY))
  return `sla:recurrence:${params.grievanceId}:${params.categoryId ?? 'unknown'}:${loc}:${bucket}`
}

/**
 * Pure explainable SLA risk & recurrence evaluator (R07, N03).
 *
 * - Stops active SLA monitoring on RESOLVED/CLOSED.
 * - Preserves existing `dueAt` on reopened cases and policy changes (never silently rewrites deadlines).
 * - Uses comparable completed historical durations (> current age) when >= minComparableSamples;
 *   otherwise explicitly falls back to DEADLINE_ONLY.
 * - Never claims calibrated probabilities.
 */
export function evaluateSlaRisk(input: {
  readonly grievance: MonitoredGrievance
  readonly currentPolicy: CategoryPolicy | null
  readonly historicalSamples: readonly HistoricalCompletionSample[]
  readonly distinctRecurringIncidents: number
  readonly priorityUnknowns?: readonly PriorityUnknownField[]
  readonly nowIso: string
  readonly thresholds?: Partial<SlaThresholds>
}): GrievanceSlaEvaluation {
  const thresholds = resolveSlaThresholds(input.thresholds)
  const { grievance, currentPolicy } = input
  const nowMs = Date.parse(input.nowIso)
  const submittedMs = Date.parse(grievance.submittedAt)
  const unresolvedAgeHours = round(Math.max(0, (nowMs - submittedMs) / MS_PER_HOUR), 2)
  const priorityUnknowns: PriorityUnknownField[] = input.priorityUnknowns
    ? [...input.priorityUnknowns]
    : currentPolicy
      ? ['severity', 'urgency', 'affectedPopulation']
      : ['severity', 'urgency', 'affectedPopulation', 'categoryPolicy']

  const historical = computeHistoricalDurationStats(
    input.historicalSamples,
    unresolvedAgeHours,
    thresholds.minComparableSamples,
  )

  const deadline = derivePolicyDeadline({
    submittedAtIso: grievance.submittedAt,
    existingDueAt: grievance.dueAt,
    policySnapshot: grievance.policySnapshot,
    currentPolicy,
  })

  // Active resolution SLA monitoring stops once verified RESOLVED or CLOSED.
  if (TERMINAL_SLA_STATUSES.includes(grievance.status)) {
    return {
      grievanceId: grievance.grievanceId,
      monitoringStopped: true,
      policyChanged: deadline.policyChanged,
      policySlaTightened: deadline.policySlaTightened,
      effectiveDueAt: deadline.effectiveDueAt,
      derivedPolicyDueAt: deadline.derivedPolicyDueAt,
      estimateLabel: ESTIMATE_LABEL,
      historical,
      distinctRecurringIncidents: input.distinctRecurringIncidents,
      priorityUnknowns,
      alerts: [],
    }
  }

  const reopened = grievance.status === 'REOPENED' || grievance.reopenedAt !== null
  const alerts: PlannedAlert[] = []

  // Do NOT fabricate a deadline when both stored dueAt and current policy SLA are unavailable.
  if (deadline.effectiveDueAt === null) {
    if (input.distinctRecurringIncidents >= thresholds.minRecurringIncidents) {
      const rf = slaRiskFactors.parse({
        basis: 'RECURRENCE_SIGNAL',
        estimateLabel: ESTIMATE_LABEL,
        evaluatedAt: input.nowIso,
        submittedAt: grievance.submittedAt,
        dueAt: null,
        derivedPolicyDueAt: null,
        originalSlaDays: deadline.originalSlaDays,
        currentPolicySlaDays: deadline.currentPolicySlaDays,
        policyVersionSnapshot: deadline.policyVersionSnapshot,
        currentPolicyVersion: deadline.currentPolicyVersion,
        policyChanged: deadline.policyChanged,
        policySlaTightened: deadline.policySlaTightened,
        unresolvedAgeHours,
        remainingHours: null,
        elapsedFraction: null,
        elapsedThreshold: thresholds.elapsedAlertFraction,
        isOverdue: false,
        reopened,
        reopenedAt: grievance.reopenedAt,
        priority: grievance.priority,
        priorityUnknowns,
        historical,
        distinctRecurringIncidents: input.distinctRecurringIncidents,
        recurrenceWindowDays: thresholds.recurrenceWindowDays,
        minRecurringIncidents: thresholds.minRecurringIncidents,
        escalationReceiptId: null,
        explanation:
          `SLA deadline unknown (no fabricated deadline). Chronic recurrence signal: ${input.distinctRecurringIncidents} distinct incidents within ${thresholds.recurrenceWindowDays}d window. Heuristic estimate, not a calibrated probability.`,
      })
      alerts.push({
        kind: 'RECURRENCE',
        severity: elevateSeverity(grievance.priority, 'RECURRENCE'),
        heuristicScore: null,
        riskFactors: rf,
        dedupeKey: buildDedupeKey({
          kind: 'RECURRENCE',
          grievanceId: grievance.grievanceId,
          effectiveDueAt: null,
          categoryId: grievance.categoryId,
          broadLocation: grievance.broadLocation,
          nowMs,
          recurrenceWindowDays: thresholds.recurrenceWindowDays,
        }),
        shouldEscalate: true,
      })
    }

    return {
      grievanceId: grievance.grievanceId,
      monitoringStopped: false,
      policyChanged: deadline.policyChanged,
      policySlaTightened: deadline.policySlaTightened,
      effectiveDueAt: null,
      derivedPolicyDueAt: null,
      estimateLabel: ESTIMATE_LABEL,
      historical,
      distinctRecurringIncidents: input.distinctRecurringIncidents,
      priorityUnknowns,
      alerts,
    }
  }

  const dueMs = Date.parse(deadline.effectiveDueAt)
  const totalWindowMs = dueMs - submittedMs
  const remainingHours = round((dueMs - nowMs) / MS_PER_HOUR, 2)
  const elapsedFraction = totalWindowMs > 0 ? round(Math.max(0, (nowMs - submittedMs) / totalWindowMs), 4) : 1
  const isOverdue = nowMs >= dueMs
  const deadlineAtRisk = !isOverdue && elapsedFraction >= thresholds.elapsedAlertFraction
  const historicalAtRisk =
    !isOverdue &&
    !historical.insufficientData &&
    historical.medianRemainingHours !== null &&
    historical.medianRemainingHours > remainingHours

  let derivedPolicyAtRisk = false
  if (!isOverdue && deadline.policySlaTightened && deadline.derivedPolicyDueAt !== null) {
    const derivedDueMs = Date.parse(deadline.derivedPolicyDueAt)
    const derivedTotal = derivedDueMs - submittedMs
    const derivedElapsed = derivedTotal > 0 ? (nowMs - submittedMs) / derivedTotal : 1
    derivedPolicyAtRisk = derivedElapsed >= thresholds.elapsedAlertFraction || nowMs >= derivedDueMs
  }

  const hasHistoricalDataUsed = !historical.insufficientData && historical.medianRemainingHours !== null
  const primaryBasis: SlaRiskBasis = isOverdue
    ? 'OVERDUE_DEADLINE'
    : hasHistoricalDataUsed
      ? 'HISTORICAL_AND_DEADLINE'
      : 'DEADLINE_ONLY'

  const heuristicScore = computeHeuristicScore({
    isOverdue,
    elapsedFraction,
    historical,
    distinctRecurringIncidents: input.distinctRecurringIncidents,
    minRecurringIncidents: thresholds.minRecurringIncidents,
    reopened,
  })

  const buildExplanation = (headline: string): string => {
    const parts: string[] = [headline]
    if (historical.insufficientData) {
      parts.push(
        `Historical fallback: DEADLINE_ONLY (sampleSize=${historical.sampleSize} < ${historical.minRequiredSamples})`,
      )
    } else {
      parts.push(
        `History n=${historical.sampleSize} completed (longer=${historical.eligibleLongerSampleSize}, median=${historical.medianDurationHours}h, remaining=${historical.medianRemainingHours ?? 'N/A'}h, breachRate=${historical.breachRateHeuristic})`,
      )
    }
    if (reopened) {
      parts.push('Reopened case preserves original deadline and requires officer review')
    }
    if (deadline.policyChanged) {
      parts.push(
        `Policy SLA changed (${deadline.originalSlaDays ?? 'unknown'}d -> ${deadline.currentPolicySlaDays ?? 'unknown'}d); original deadline preserved`,
      )
    }
    parts.push('Heuristic estimate, not a calibrated probability')
    return parts.join('. ')
  }

  if (isOverdue) {
    const overdueHours = round(Math.abs(remainingHours), 2)
    const rf = slaRiskFactors.parse({
      basis: 'OVERDUE_DEADLINE',
      estimateLabel: ESTIMATE_LABEL,
      evaluatedAt: input.nowIso,
      submittedAt: grievance.submittedAt,
      dueAt: deadline.effectiveDueAt,
      derivedPolicyDueAt: deadline.derivedPolicyDueAt,
      originalSlaDays: deadline.originalSlaDays,
      currentPolicySlaDays: deadline.currentPolicySlaDays,
      policyVersionSnapshot: deadline.policyVersionSnapshot,
      currentPolicyVersion: deadline.currentPolicyVersion,
      policyChanged: deadline.policyChanged,
      policySlaTightened: deadline.policySlaTightened,
      unresolvedAgeHours,
      remainingHours,
      elapsedFraction,
      elapsedThreshold: thresholds.elapsedAlertFraction,
      isOverdue: true,
      reopened,
      reopenedAt: grievance.reopenedAt,
      priority: grievance.priority,
      priorityUnknowns,
      historical,
      distinctRecurringIncidents: input.distinctRecurringIncidents,
      recurrenceWindowDays: thresholds.recurrenceWindowDays,
      minRecurringIncidents: thresholds.minRecurringIncidents,
      escalationReceiptId: null,
      explanation: buildExplanation(`Overdue by ${overdueHours}h past deadline ${deadline.effectiveDueAt}`),
    })
    alerts.push({
      kind: 'OVERDUE',
      severity: elevateSeverity(grievance.priority, 'OVERDUE'),
      heuristicScore,
      riskFactors: rf,
      dedupeKey: buildDedupeKey({
        kind: 'OVERDUE',
        grievanceId: grievance.grievanceId,
        effectiveDueAt: deadline.effectiveDueAt,
        categoryId: grievance.categoryId,
        broadLocation: grievance.broadLocation,
        nowMs,
        recurrenceWindowDays: thresholds.recurrenceWindowDays,
      }),
      shouldEscalate: true,
    })
  } else if (deadlineAtRisk || historicalAtRisk || reopened || derivedPolicyAtRisk) {
    const triggers: string[] = []
    if (deadlineAtRisk) triggers.push(`elapsed ${(elapsedFraction * 100).toFixed(1)}% >= ${(thresholds.elapsedAlertFraction * 100).toFixed(0)}%`)
    if (historicalAtRisk) triggers.push(`comparable remaining ${historical.medianRemainingHours}h > left ${remainingHours}h`)
    if (reopened) triggers.push('reopened case review')
    if (derivedPolicyAtRisk) triggers.push('tightened current policy SLA')

    const rf = slaRiskFactors.parse({
      basis: primaryBasis,
      estimateLabel: ESTIMATE_LABEL,
      evaluatedAt: input.nowIso,
      submittedAt: grievance.submittedAt,
      dueAt: deadline.effectiveDueAt,
      derivedPolicyDueAt: deadline.derivedPolicyDueAt,
      originalSlaDays: deadline.originalSlaDays,
      currentPolicySlaDays: deadline.currentPolicySlaDays,
      policyVersionSnapshot: deadline.policyVersionSnapshot,
      currentPolicyVersion: deadline.currentPolicyVersion,
      policyChanged: deadline.policyChanged,
      policySlaTightened: deadline.policySlaTightened,
      unresolvedAgeHours,
      remainingHours,
      elapsedFraction,
      elapsedThreshold: thresholds.elapsedAlertFraction,
      isOverdue: false,
      reopened,
      reopenedAt: grievance.reopenedAt,
      priority: grievance.priority,
      priorityUnknowns,
      historical,
      distinctRecurringIncidents: input.distinctRecurringIncidents,
      recurrenceWindowDays: thresholds.recurrenceWindowDays,
      minRecurringIncidents: thresholds.minRecurringIncidents,
      escalationReceiptId: null,
      explanation: buildExplanation(`Pre-deadline SLA risk (${triggers.join(', ')})`),
    })
    alerts.push({
      kind: 'AT_RISK',
      severity: elevateSeverity(grievance.priority, 'AT_RISK'),
      heuristicScore,
      riskFactors: rf,
      dedupeKey: buildDedupeKey({
        kind: 'AT_RISK',
        grievanceId: grievance.grievanceId,
        effectiveDueAt: deadline.effectiveDueAt,
        categoryId: grievance.categoryId,
        broadLocation: grievance.broadLocation,
        nowMs,
        recurrenceWindowDays: thresholds.recurrenceWindowDays,
      }),
      shouldEscalate: true,
    })
  }

  if (input.distinctRecurringIncidents >= thresholds.minRecurringIncidents) {
    const rf = slaRiskFactors.parse({
      basis: 'RECURRENCE_SIGNAL',
      estimateLabel: ESTIMATE_LABEL,
      evaluatedAt: input.nowIso,
      submittedAt: grievance.submittedAt,
      dueAt: deadline.effectiveDueAt,
      derivedPolicyDueAt: deadline.derivedPolicyDueAt,
      originalSlaDays: deadline.originalSlaDays,
      currentPolicySlaDays: deadline.currentPolicySlaDays,
      policyVersionSnapshot: deadline.policyVersionSnapshot,
      currentPolicyVersion: deadline.currentPolicyVersion,
      policyChanged: deadline.policyChanged,
      policySlaTightened: deadline.policySlaTightened,
      unresolvedAgeHours,
      remainingHours,
      elapsedFraction,
      elapsedThreshold: thresholds.elapsedAlertFraction,
      isOverdue,
      reopened,
      reopenedAt: grievance.reopenedAt,
      priority: grievance.priority,
      priorityUnknowns,
      historical,
      distinctRecurringIncidents: input.distinctRecurringIncidents,
      recurrenceWindowDays: thresholds.recurrenceWindowDays,
      minRecurringIncidents: thresholds.minRecurringIncidents,
      escalationReceiptId: null,
      explanation: buildExplanation(
        `Chronic recurrence signal: ${input.distinctRecurringIncidents} distinct incidents within ${thresholds.recurrenceWindowDays}d window`,
      ),
    })
    alerts.push({
      kind: 'RECURRENCE',
      severity: elevateSeverity(grievance.priority, 'RECURRENCE'),
      heuristicScore,
      riskFactors: rf,
      dedupeKey: buildDedupeKey({
        kind: 'RECURRENCE',
        grievanceId: grievance.grievanceId,
        effectiveDueAt: deadline.effectiveDueAt,
        categoryId: grievance.categoryId,
        broadLocation: grievance.broadLocation,
        nowMs,
        recurrenceWindowDays: thresholds.recurrenceWindowDays,
      }),
      shouldEscalate: true,
    })
  }

  return {
    grievanceId: grievance.grievanceId,
    monitoringStopped: false,
    policyChanged: deadline.policyChanged,
    policySlaTightened: deadline.policySlaTightened,
    effectiveDueAt: deadline.effectiveDueAt,
    derivedPolicyDueAt: deadline.derivedPolicyDueAt,
    estimateLabel: ESTIMATE_LABEL,
    historical,
    distinctRecurringIncidents: input.distinctRecurringIncidents,
    priorityUnknowns,
    alerts,
  }
}
