import { z } from 'zod'
import { id, mutation, priority, sourceId, text, timestamp, version } from './common.js'

export const slaAlertKind = z.enum(['AT_RISK', 'OVERDUE', 'RECURRENCE'])
export const slaAlertStatus = z.enum(['OPEN', 'ACKNOWLEDGED'])
export const slaEscalationStatus = z.enum(['NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED'])
export const slaRiskBasis = z.enum([
  'HISTORICAL_AND_DEADLINE',
  'DEADLINE_ONLY',
  'OVERDUE_DEADLINE',
  'RECURRENCE_SIGNAL',
  'UNKNOWN_SLA',
])
export const slaEstimateLabel = z.literal('HEURISTIC_ESTIMATE_NOT_CALIBRATED_PROBABILITY')

export const prioritySeverity = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const priorityUrgency = z.enum(['LOW', 'MEDIUM', 'HIGH', 'IMMEDIATE'])
export const priorityUnknownField = z.enum([
  'severity',
  'urgency',
  'affectedPopulation',
  'categoryPolicy',
])

export const priorityAssessment = z.strictObject({
  priority,
  severity: prioritySeverity.nullable(),
  urgency: priorityUrgency.nullable(),
  affectedPopulation: z.int().positive().nullable(),
  policyDefaultPriority: priority.nullable(),
  floorApplied: z.boolean(),
  unknowns: z.array(priorityUnknownField),
  requiresHumanReview: z.boolean(),
  sentimentIgnoredAsDriver: z.boolean(),
  duplicateCountIgnoredAsPopulation: z.boolean(),
  explanation: text,
})

export const priorityOverride = mutation.extend({
  priority,
  reason: text,
})

export const historicalDurationStats = z.strictObject({
  sampleSize: z.int().nonnegative(),
  eligibleLongerSampleSize: z.int().nonnegative(),
  minRequiredSamples: z.int().positive(),
  insufficientData: z.boolean(),
  medianDurationHours: z.number().nonnegative().nullable(),
  p75DurationHours: z.number().nonnegative().nullable(),
  medianRemainingHours: z.number().nonnegative().nullable(),
  breachCount: z.int().nonnegative(),
  breachRateHeuristic: z.number().min(0).max(1).nullable(),
  selectionBiasDisclosure: text,
})

export const slaRiskFactors = z.strictObject({
  basis: slaRiskBasis,
  estimateLabel: slaEstimateLabel,
  evaluatedAt: timestamp,
  submittedAt: timestamp,
  dueAt: timestamp.nullable(),
  derivedPolicyDueAt: timestamp.nullable(),
  originalSlaDays: z.int().positive().nullable(),
  currentPolicySlaDays: z.int().positive().nullable(),
  policyVersionSnapshot: sourceId.nullable(),
  currentPolicyVersion: sourceId.nullable(),
  policyChanged: z.boolean(),
  policySlaTightened: z.boolean(),
  unresolvedAgeHours: z.number().nonnegative(),
  remainingHours: z.number().nullable(),
  elapsedFraction: z.number().nonnegative().nullable(),
  elapsedThreshold: z.number().positive(),
  isOverdue: z.boolean(),
  reopened: z.boolean(),
  reopenedAt: timestamp.nullable(),
  priority,
  priorityUnknowns: z.array(priorityUnknownField),
  historical: historicalDurationStats,
  distinctRecurringIncidents: z.int().nonnegative(),
  recurrenceWindowDays: z.number().positive(),
  minRecurringIncidents: z.int().positive(),
  escalationReceiptId: id.nullable(),
  explanation: text,
})

export const slaAlert = z.strictObject({
  alertId: id,
  grievanceId: id,
  kind: slaAlertKind,
  createdAt: timestamp,
  acknowledgedAt: timestamp.nullable(),
  version,
  status: slaAlertStatus.optional(),
  severity: priority.optional(),
  heuristicScore: z.number().min(0).max(1).nullable().optional(),
  estimateLabel: slaEstimateLabel.optional(),
  riskFactors: slaRiskFactors.nullable().optional(),
  escalationWorkOrderId: id.nullable().optional(),
  escalationStatus: slaEscalationStatus.optional(),
  acknowledgedBy: id.nullable().optional(),
  reference: sourceId.optional(),
  departmentId: sourceId.nullable().optional(),
  updatedAt: timestamp.optional(),
})

export type SlaAlert = z.infer<typeof slaAlert>
export type SlaAlertKind = z.infer<typeof slaAlertKind>
export type SlaAlertStatus = z.infer<typeof slaAlertStatus>
export type SlaEscalationStatus = z.infer<typeof slaEscalationStatus>
export type SlaRiskBasis = z.infer<typeof slaRiskBasis>
export type SlaRiskFactors = z.infer<typeof slaRiskFactors>
export type HistoricalDurationStats = z.infer<typeof historicalDurationStats>
export type PriorityAssessment = z.infer<typeof priorityAssessment>
export type PrioritySeverity = z.infer<typeof prioritySeverity>
export type PriorityUrgency = z.infer<typeof priorityUrgency>
export type PriorityUnknownField = z.infer<typeof priorityUnknownField>
export type PriorityOverride = z.infer<typeof priorityOverride>
