import {
  priorityAssessment,
  type PriorityAssessment,
  type PrioritySeverity,
  type PriorityUnknownField,
  type PriorityUrgency,
} from '@nivaran/contracts'
import type { GrievancePriority } from '../grievances/index.js'
import { computeDueAt, type CategoryPolicy, type PolicySnapshot } from '../policy/index.js'
import type { HolisticPriorityInput } from './types.js'

const PRIORITY_RANK: Record<GrievancePriority, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
}

const RANK_TO_PRIORITY: Record<number, GrievancePriority> = {
  1: 'LOW',
  2: 'MEDIUM',
  3: 'HIGH',
  4: 'CRITICAL',
}

const SEVERITY_SCORE: Record<PrioritySeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
}

const URGENCY_SCORE: Record<PriorityUrgency, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  IMMEDIATE: 4,
}

function populationBoost(affectedPopulation: number | null): number {
  if (affectedPopulation === null) return 0
  if (affectedPopulation > 200) return 1.5
  if (affectedPopulation > 50) return 1.0
  if (affectedPopulation > 10) return 0.5
  return 0
}

function clampRank(value: number): number {
  if (value >= 3.75) return 4
  if (value >= 2.75) return 3
  if (value >= 1.75) return 2
  return 1
}

/**
 * Deterministic holistic priority calculation (R08).
 *
 * Rules:
 * - Combines explicit severity, urgency, and affected population.
 * - Unknown inputs remain explicitly listed in `unknowns` and trigger `requiresHumanReview: true`.
 * - Category master `defaultPriority` acts as a non-lowerable floor (`floorApplied`).
 * - Sentiment alone NEVER drives priority (`sentimentIgnoredAsDriver: true`).
 * - Duplicate report count NEVER infers affected population (`duplicateCountIgnoredAsPopulation: true`).
 */
export function calculateHolisticPriority(input: HolisticPriorityInput): PriorityAssessment {
  const severity: PrioritySeverity | null = input.severity ?? null
  const urgency: PriorityUrgency | null = input.urgency ?? null
  const rawPop = input.affectedPopulation
  const affectedPopulation: number | null =
    typeof rawPop === 'number' && Number.isInteger(rawPop) && rawPop > 0 ? rawPop : null
  const policyDefaultPriority: GrievancePriority | null = input.categoryDefaultPriority ?? null

  const unknowns: PriorityUnknownField[] = []
  if (severity === null) unknowns.push('severity')
  if (urgency === null) unknowns.push('urgency')
  if (affectedPopulation === null) unknowns.push('affectedPopulation')
  if (policyDefaultPriority === null) unknowns.push('categoryPolicy')

  const knownDrivers: number[] = []
  if (severity !== null) knownDrivers.push(SEVERITY_SCORE[severity])
  if (urgency !== null) knownDrivers.push(URGENCY_SCORE[urgency])

  let computedRank: number
  if (knownDrivers.length > 0) {
    const base = knownDrivers.reduce((sum, n) => sum + n, 0) / knownDrivers.length
    const popBoost = populationBoost(affectedPopulation)
    computedRank = clampRank(base + popBoost)
    // Immediate critical life-safety severity or very large population guarantees at least HIGH/CRITICAL.
    if (severity === 'CRITICAL') computedRank = Math.max(computedRank, 4)
    else if (urgency === 'IMMEDIATE' && affectedPopulation !== null && affectedPopulation > 50) {
      computedRank = 4
    }
  } else if (affectedPopulation !== null) {
    // Only affected population is known (no severity/urgency): map conservatively and mark unknowns for review.
    computedRank = clampRank(1 + populationBoost(affectedPopulation))
  } else {
    // No explicit impact drivers known; rely on policy floor or conservative MEDIUM default for review.
    computedRank = policyDefaultPriority ? PRIORITY_RANK[policyDefaultPriority] : 2
  }

  let finalRank = computedRank
  let floorApplied = false
  if (policyDefaultPriority !== null && PRIORITY_RANK[policyDefaultPriority] > finalRank) {
    finalRank = PRIORITY_RANK[policyDefaultPriority]
    floorApplied = true
  }

  const finalPriority = RANK_TO_PRIORITY[finalRank] ?? 'MEDIUM'
  const parts: string[] = [
    `Priority ${finalPriority}`,
    `severity=${severity ?? 'UNKNOWN'}`,
    `urgency=${urgency ?? 'UNKNOWN'}`,
    `affectedPopulation=${affectedPopulation ?? 'UNKNOWN'}`,
  ]
  if (policyDefaultPriority) {
    parts.push(`policyFloor=${policyDefaultPriority}${floorApplied ? ' (applied)' : ''}`)
  } else {
    parts.push('policyFloor=UNKNOWN')
  }
  if (unknowns.length > 0) {
    parts.push(`explicitUnknowns=[${unknowns.join(',')}] require human review`)
  }
  parts.push('sentiment and duplicate count alone never set priority')

  return priorityAssessment.parse({
    priority: finalPriority,
    severity,
    urgency,
    affectedPopulation,
    policyDefaultPriority,
    floorApplied,
    unknowns,
    requiresHumanReview: unknowns.length > 0,
    sentimentIgnoredAsDriver: true,
    duplicateCountIgnoredAsPopulation: true,
    explanation: parts.join('; '),
  })
}

export type PolicyDeadlineResult = {
  /** Preserved operational deadline. NEVER silently rewritten when category policy changes. */
  readonly effectiveDueAt: string | null
  /** Deadline derived purely from current category policy `slaDays` and `submittedAt`. */
  readonly derivedPolicyDueAt: string | null
  readonly originalSlaDays: number | null
  readonly currentPolicySlaDays: number | null
  readonly policyVersionSnapshot: string | null
  readonly currentPolicyVersion: string | null
  readonly policyChanged: boolean
  readonly policySlaTightened: boolean
  readonly deadlineUnknown: boolean
}

/**
 * Derives SLA deadline from current category policy without silently overwriting
 * an existing grievance's stored `dueAt` snapshot.
 */
export function derivePolicyDeadline(params: {
  readonly submittedAtIso: string
  readonly existingDueAt: string | null
  readonly policySnapshot: PolicySnapshot | null
  readonly currentPolicy: CategoryPolicy | null
}): PolicyDeadlineResult {
  const { submittedAtIso, existingDueAt, policySnapshot, currentPolicy } = params
  const originalSlaDays = policySnapshot?.slaDays ?? null
  const currentPolicySlaDays = currentPolicy?.slaDays ?? null
  const policyVersionSnapshot = policySnapshot?.policyVersion ?? null
  const currentPolicyVersion = currentPolicy?.policyVersion ?? null

  const derivedPolicyDueAt = currentPolicy
    ? computeDueAt(submittedAtIso, currentPolicy.slaDays)
    : null

  // Preserve original due date when present; derive from current policy only if none was stored yet.
  const effectiveDueAt = existingDueAt ?? derivedPolicyDueAt

  const versionChanged =
    policyVersionSnapshot !== null &&
    currentPolicyVersion !== null &&
    policyVersionSnapshot !== currentPolicyVersion
  const slaChanged =
    originalSlaDays !== null &&
    currentPolicySlaDays !== null &&
    originalSlaDays !== currentPolicySlaDays
  const policyChanged = versionChanged || slaChanged
  const policySlaTightened =
    originalSlaDays !== null &&
    currentPolicySlaDays !== null &&
    currentPolicySlaDays < originalSlaDays

  return {
    effectiveDueAt,
    derivedPolicyDueAt,
    originalSlaDays,
    currentPolicySlaDays,
    policyVersionSnapshot,
    currentPolicyVersion,
    policyChanged,
    policySlaTightened,
    deadlineUnknown: effectiveDueAt === null,
  }
}
