import { createHash } from 'node:crypto'
import type { DissatisfactionReason, FeedbackOutcome } from '@nivaran/contracts'

export type CollectiveReviewLevel =
  | 'NONE'
  | 'INDIVIDUAL_DISPUTE'
  | 'INCIDENT_REASSESSMENT'
  | 'HIGH_PRIORITY_REVIEW'
  | 'SENIOR_INTERVENTION'

export type CollectiveThresholds = {
  readonly level2MinFailedCitizens: number
  readonly level3MinFailedCitizens: number
  readonly level3MinFailureRatePct: number
  readonly level4MinFailedCitizens: number
  readonly level4MinFailureRatePct: number
  readonly serviceQualityMinRatings: number
  readonly serviceQualityMaxAvgRating: number
  readonly lowRatingMax: number
}

export const DEFAULT_COLLECTIVE_THRESHOLDS: CollectiveThresholds = Object.freeze({
  level2MinFailedCitizens: 2,
  level3MinFailedCitizens: 3,
  level3MinFailureRatePct: 30,
  level4MinFailedCitizens: 5,
  level4MinFailureRatePct: 50,
  serviceQualityMinRatings: 5,
  serviceQualityMaxAvgRating: 3,
  lowRatingMax: 2,
})

export type IncidentFeedbackEntry = {
  readonly feedbackId: string
  readonly grievanceId: string
  readonly citizenId: string
  readonly resolutionCycleId: string
  readonly outcome: FeedbackOutcome
  readonly rating?: number | null | undefined
  readonly dissatisfactionReason?: DissatisfactionReason | null | undefined
  readonly comment?: string | null | undefined
  readonly submittedAt: string
}

export type IncidentFeedbackReasonCount = {
  readonly reason: DissatisfactionReason
  readonly count: number
}

export type CollectiveFeedbackAggregate = {
  readonly incidentId: string
  readonly resolutionCycleId: string
  readonly eligibleGrievances: number
  readonly eligibleCitizens: number
  readonly respondingCitizens: number
  readonly awaitingFeedbackCitizens: number
  readonly completelyResolvedCount: number
  readonly partiallyResolvedCount: number
  readonly unresolvedCount: number
  readonly failedOutcomesCount: number
  readonly failureRatePct: number
  readonly participationRatePct: number
  readonly ratingCount: number
  readonly averageRating: number | null
  readonly lowRatingsCount: number
  readonly commonReasons: readonly IncidentFeedbackReasonCount[]
  readonly reviewLevel: CollectiveReviewLevel
  readonly serviceQualityAlert: boolean
  readonly repeatedCycleFailure: boolean
  readonly recommendPreventiveInvestigation: boolean
  readonly preserveCriticalUrgency: true
  readonly idempotencySignature: string
}

const REASON_LABELS: Readonly<Record<DissatisfactionReason, string>> = {
  PROBLEM_STILL_EXISTS: 'continued issue / unresolved service',
  WORK_INCOMPLETE: 'incomplete repair work',
  RECURRED: 'problem recurred after repair',
  WRONG_LOCATION: 'incorrect location addressed',
  INCORRECT_INFO: 'inaccurate resolution details',
  EVIDENCE_MISMATCH: 'evidence mismatch',
  OTHER: 'other citizen-reported concern',
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Strips potential prompt-injection or control characters from untrusted feedback text.
 * Numerical metrics and thresholds are NEVER derived from untrusted comments.
 */
export function sanitizeUntrustedComment(raw: string | null | undefined): string {
  if (!raw) return ''
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code === 10 || code === 13) out += ' '
    else if (code >= 32 && code !== 127) out += raw[i]
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 240)
}

function isFailedOutcome(outcome: FeedbackOutcome): boolean {
  return outcome === 'PARTIALLY_RESOLVED' || outcome === 'NOT_RESOLVED'
}

/**
 * Deterministically aggregates citizen feedback for ONE shared incident resolution cycle.
 * - Counts at most ONE authoritative response per distinct citizen within the same cycle
 *   (multiple grievances from the same citizen never artificially inflate failure rate).
 * - Excludes feedback belonging to other/previous resolution cycles.
 * - Excludes missing ratings from average calculations.
 * - Never interprets silence as satisfaction or failure.
 */
export function aggregateIncidentFeedback(input: {
  readonly incidentId: string
  readonly resolutionCycleId: string
  readonly eligibleMembers: ReadonlyArray<{
    readonly grievanceId: string
    readonly citizenId: string
    readonly isCritical?: boolean
  }>
  readonly feedbackEntries: readonly IncidentFeedbackEntry[]
  readonly previousFailedCyclesCount?: number
  readonly thresholds?: Partial<CollectiveThresholds>
}): CollectiveFeedbackAggregate {
  const t: CollectiveThresholds = {
    ...DEFAULT_COLLECTIVE_THRESHOLDS,
    ...input.thresholds,
  }

  const eligibleGrievanceIds = new Set(input.eligibleMembers.map(m => m.grievanceId))
  const eligibleCitizenIds = new Set(input.eligibleMembers.map(m => m.citizenId))
  const hasCritical = input.eligibleMembers.some(m => m.isCritical === true)

  // Keep only entries linked to eligible grievances AND the current shared resolution cycle.
  // Deduplicate to one authoritative response per distinct citizen: latest timestamp wins,
  // unless an earlier entry in the same cycle already recorded a failed outcome? No — latest
  // authoritative submission per citizen for the cycle is deterministic; tie-break by feedbackId.
  const latestByCitizen = new Map<string, IncidentFeedbackEntry>()
  for (const entry of input.feedbackEntries) {
    if (entry.resolutionCycleId !== input.resolutionCycleId) continue
    if (!eligibleGrievanceIds.has(entry.grievanceId)) continue
    if (!eligibleCitizenIds.has(entry.citizenId)) continue

    const prev = latestByCitizen.get(entry.citizenId)
    if (!prev) {
      latestByCitizen.set(entry.citizenId, entry)
      continue
    }
    const prevMs = Date.parse(prev.submittedAt)
    const nextMs = Date.parse(entry.submittedAt)
    // Prefer failed outcome if same citizen has both positive and negative reports in same cycle
    // so an unresolved grievance from the same citizen is never silently masked by another resolved one.
    if (isFailedOutcome(entry.outcome) && !isFailedOutcome(prev.outcome)) {
      latestByCitizen.set(entry.citizenId, entry)
    } else if (isFailedOutcome(entry.outcome) === isFailedOutcome(prev.outcome)) {
      if (nextMs > prevMs || (nextMs === prevMs && entry.feedbackId.localeCompare(prev.feedbackId) > 0)) {
        latestByCitizen.set(entry.citizenId, entry)
      }
    }
  }

  let completelyResolvedCount = 0
  let partiallyResolvedCount = 0
  let unresolvedCount = 0
  let ratingSum = 0
  let ratingCount = 0
  let lowRatingsCount = 0
  const reasonCounts = new Map<DissatisfactionReason, number>()

  for (const entry of latestByCitizen.values()) {
    if (entry.outcome === 'COMPLETELY_RESOLVED') completelyResolvedCount++
    else if (entry.outcome === 'PARTIALLY_RESOLVED') partiallyResolvedCount++
    else unresolvedCount++

    if (typeof entry.rating === 'number' && Number.isFinite(entry.rating) && entry.rating >= 1 && entry.rating <= 5) {
      ratingSum += entry.rating
      ratingCount++
      if (entry.rating <= t.lowRatingMax) lowRatingsCount++
    }
    if (entry.dissatisfactionReason && isFailedOutcome(entry.outcome)) {
      reasonCounts.set(entry.dissatisfactionReason, (reasonCounts.get(entry.dissatisfactionReason) ?? 0) + 1)
    } else if (entry.dissatisfactionReason && entry.rating !== null && entry.rating !== undefined && entry.rating <= t.lowRatingMax) {
      reasonCounts.set(entry.dissatisfactionReason, (reasonCounts.get(entry.dissatisfactionReason) ?? 0) + 1)
    }
  }

  const eligibleGrievances = eligibleGrievanceIds.size
  const eligibleCitizens = eligibleCitizenIds.size
  const respondingCitizens = latestByCitizen.size
  const awaitingFeedbackCitizens = Math.max(0, eligibleCitizens - respondingCitizens)
  const failedOutcomesCount = partiallyResolvedCount + unresolvedCount

  const failureRatePct = respondingCitizens > 0 ? round1((failedOutcomesCount / respondingCitizens) * 100) : 0
  const participationRatePct = eligibleCitizens > 0 ? round1((respondingCitizens / eligibleCitizens) * 100) : 0
  const averageRating = ratingCount > 0 ? round2(ratingSum / ratingCount) : null

  const commonReasons: IncidentFeedbackReasonCount[] = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.reason.localeCompare(b.reason)))

  // Highest applicable level evaluation (collective priority is separate from individual escalation).
  let reviewLevel: CollectiveReviewLevel = 'NONE'
  if (failedOutcomesCount >= t.level4MinFailedCitizens && failureRatePct >= t.level4MinFailureRatePct) {
    reviewLevel = 'SENIOR_INTERVENTION'
  } else if (failedOutcomesCount >= t.level3MinFailedCitizens && failureRatePct >= t.level3MinFailureRatePct) {
    reviewLevel = 'HIGH_PRIORITY_REVIEW'
  } else if (failedOutcomesCount >= t.level2MinFailedCitizens) {
    reviewLevel = 'INCIDENT_REASSESSMENT'
  } else if (failedOutcomesCount === 1) {
    reviewLevel = 'INDIVIDUAL_DISPUTE'
  }

  // Low ratings alone NEVER trigger reopening or escalate to infrastructure emergency.
  const serviceQualityAlert =
    ratingCount >= t.serviceQualityMinRatings &&
    averageRating !== null &&
    averageRating < t.serviceQualityMaxAvgRating

  const repeatedCycleFailure =
    (input.previousFailedCyclesCount ?? 0) >= 1 &&
    (reviewLevel === 'INCIDENT_REASSESSMENT' ||
      reviewLevel === 'HIGH_PRIORITY_REVIEW' ||
      reviewLevel === 'SENIOR_INTERVENTION')

  const recommendPreventiveInvestigation = repeatedCycleFailure || (hasCritical && failedOutcomesCount >= 1)

  const signaturePayload = [
    input.incidentId,
    input.resolutionCycleId,
    reviewLevel,
    serviceQualityAlert ? 'SQ1' : 'SQ0',
    repeatedCycleFailure ? 'RP1' : 'RP0',
    respondingCitizens,
    failedOutcomesCount,
    ratingCount,
  ].join(':')
  const idempotencySignature = createHash('sha256').update(signaturePayload).digest('hex').slice(0, 24)

  return {
    incidentId: input.incidentId,
    resolutionCycleId: input.resolutionCycleId,
    eligibleGrievances,
    eligibleCitizens,
    respondingCitizens,
    awaitingFeedbackCitizens,
    completelyResolvedCount,
    partiallyResolvedCount,
    unresolvedCount,
    failedOutcomesCount,
    failureRatePct,
    participationRatePct,
    ratingCount,
    averageRating,
    lowRatingsCount,
    commonReasons,
    reviewLevel,
    serviceQualityAlert,
    repeatedCycleFailure,
    recommendPreventiveInvestigation,
    preserveCriticalUrgency: true,
    idempotencySignature,
  }
}

export function buildDeterministicCollectiveSummary(
  stats: CollectiveFeedbackAggregate,
  context: {
    readonly title: string
    readonly locality?: string | null
    readonly departmentName?: string | null
  },
): string {
  const locationPart = context.locality?.trim() ? ` in ${context.locality.trim()}` : ''
  const deptPart = context.departmentName?.trim() ? ` (${context.departmentName.trim()})` : ''

  if (stats.respondingCitizens === 0) {
    return `${context.title}${locationPart}${deptPart}: awaiting citizen feedback across ${stats.eligibleCitizens} eligible citizen(s). No satisfaction or failure is inferred from silence.`
  }

  const levelPhrase =
    stats.reviewLevel === 'SENIOR_INTERVENTION'
      ? 'requires senior-level intervention'
      : stats.reviewLevel === 'HIGH_PRIORITY_REVIEW'
        ? 'requires high-priority supervisor review'
        : stats.reviewLevel === 'INCIDENT_REASSESSMENT'
          ? 'requires reassessment'
          : stats.serviceQualityAlert
            ? 'has a service-quality alert from low ratings'
            : 'has received citizen resolution feedback'

  const parts: string[] = [
    `${context.title}${locationPart}${deptPart} ${levelPhrase}.`,
    `Of ${stats.respondingCitizens} responding citizen(s), ${stats.failedOutcomesCount} reported incomplete or unresolved service after the latest repair.`,
    `The reported failure rate is ${stats.failureRatePct}%.`,
  ]

  if (stats.averageRating !== null) {
    parts.push(`Average rating is ${stats.averageRating}/5 (${stats.ratingCount} rating(s)).`)
  }

  const topReason = stats.commonReasons[0]
  if (topReason) {
    parts.push(`The most common concern is ${REASON_LABELS[topReason.reason]}.`)
  }

  if (stats.repeatedCycleFailure) {
    parts.push('Repeated failed resolution cycles detected; root-cause and preventive inspection are recommended.')
  } else if (stats.reviewLevel === 'SENIOR_INTERVENTION' || stats.reviewLevel === 'HIGH_PRIORITY_REVIEW') {
    parts.push('Independent field verification is recommended.')
  } else if (stats.serviceQualityAlert && stats.failedOutcomesCount === 0) {
    parts.push('No grievances were automatically reopened solely due to low ratings.')
  }

  return parts.join(' ')
}

export async function buildCollectiveSummary(
  stats: CollectiveFeedbackAggregate,
  context: {
    readonly title: string
    readonly locality?: string | null
    readonly departmentName?: string | null
    readonly aiSummarizer?: (deterministicFacts: string) => Promise<string | null>
  },
): Promise<{ readonly summary: string; readonly source: 'AI' | 'DETERMINISTIC' }> {
  const deterministic = buildDeterministicCollectiveSummary(stats, context)
  if (!context.aiSummarizer) {
    return { summary: deterministic, source: 'DETERMINISTIC' }
  }
  try {
    const aiText = await context.aiSummarizer(deterministic)
    const cleaned = aiText?.trim()
    if (cleaned && cleaned.length >= 16 && cleaned.length <= 1200) {
      return { summary: cleaned, source: 'AI' }
    }
  } catch {
    // Deterministic fallback whenever AI summarization is unavailable.
  }
  return { summary: deterministic, source: 'DETERMINISTIC' }
}
