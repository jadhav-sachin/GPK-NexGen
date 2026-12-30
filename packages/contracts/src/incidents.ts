import { z } from 'zod'
import { id, mutation, sourceId, status, text, timestamp, version } from './common.js'

export const incidentKind = z.enum(['DUPLICATE_CLUSTER', 'RECURRING_INCIDENT'])
export const incidentStatus = z.enum(['CANDIDATE', 'CONFIRMED', 'REJECTED'])
export const memberState = z.enum(['CANDIDATE', 'CONFIRMED', 'REJECTED'])
export const memberRelation = z.enum(['DUPLICATE_CANDIDATE', 'RECURRING_INSTANCE'])
export const similarityMode = z.enum(['VECTOR', 'KEYWORD', 'NONE'])

export const memberEvidence = z.strictObject({
  retrievalMode: similarityMode,
  semanticSimilarity: z.number().min(-1).max(1).nullable(),
  keywordOverlap: z.number().min(0).max(1).nullable(),
  locationMatch: z.boolean(),
  missingLocation: z.boolean(),
  categoryCompatible: z.boolean(),
  temporalDeltaHours: z.number().nonnegative(),
  withinDuplicateWindow: z.boolean(),
  withinRecurrenceWindow: z.boolean(),
  priorCaseClosed: z.boolean(),
  comparedToGrievanceId: id.nullable(),
  thresholds: z.strictObject({
    semanticSimilarity: z.number().min(0).max(1),
    duplicateWindowDays: z.number().positive(),
    recurrenceWindowDays: z.number().positive(),
    minKeywordOverlap: z.number().min(0).max(1),
  }),
  explanation: text,
})

export const incidentMember = z.strictObject({
  grievanceId: id,
  state: memberState,
  reference: sourceId.optional(),
  departmentId: sourceId.nullable().optional(),
  grievanceStatus: status.optional(),
  submittedAt: timestamp.optional(),
  relation: memberRelation.optional(),
  score: z.number().min(-1).max(1).nullable().optional(),
  evidence: memberEvidence.nullable().optional(),
  reviewerId: id.nullable().optional(),
  decisionReason: text.nullable().optional(),
  reviewedAt: timestamp.nullable().optional(),
})

export const collectiveReviewLevel = z.enum([
  'NONE',
  'INDIVIDUAL_DISPUTE',
  'INCIDENT_REASSESSMENT',
  'HIGH_PRIORITY_REVIEW',
  'SENIOR_INTERVENTION',
])

export const collectiveFeedbackSummary = z.strictObject({
  resolutionCycleId: sourceId,
  eligibleGrievances: z.int().nonnegative(),
  eligibleCitizens: z.int().nonnegative(),
  respondingCitizens: z.int().nonnegative(),
  awaitingFeedbackCitizens: z.int().nonnegative(),
  completelyResolvedCount: z.int().nonnegative(),
  partiallyResolvedCount: z.int().nonnegative(),
  unresolvedCount: z.int().nonnegative(),
  failedOutcomesCount: z.int().nonnegative(),
  failureRatePct: z.number().min(0).max(100),
  participationRatePct: z.number().min(0).max(100),
  averageRating: z.number().min(1).max(5).nullable(),
  lowRatingsCount: z.int().nonnegative(),
  reviewLevel: collectiveReviewLevel,
  serviceQualityAlert: z.boolean(),
  repeatedCycleFailure: z.boolean(),
  commonReasons: z.array(z.strictObject({ reason: z.string().min(1).max(64), count: z.int().positive() })).max(10),
  summary: text,
  recommendedAction: text,
})

export const incident = z.strictObject({
  incidentId: id,
  version,
  kind: incidentKind.optional(),
  status: incidentStatus.optional(),
  categoryId: sourceId.nullable().optional(),
  departmentId: sourceId.nullable().optional(),
  broadLocation: z.string().trim().min(1).max(500).nullable().optional(),
  evidenceSummary: text.nullable().optional(),
  windowDays: z.number().positive().optional(),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  collectiveFeedback: collectiveFeedbackSummary.nullable().optional(),
  members: z.array(incidentMember),
})

export const membershipDecision = mutation.extend({
  decision: z.enum(['CONFIRM', 'REJECT']),
  reason: text,
})

export type Incident = z.infer<typeof incident>
export type IncidentMember = z.infer<typeof incidentMember>
export type MemberEvidence = z.infer<typeof memberEvidence>
export type IncidentKind = z.infer<typeof incidentKind>
export type IncidentStatus = z.infer<typeof incidentStatus>
export type MemberRelation = z.infer<typeof memberRelation>
export type CollectiveReviewLevel = z.infer<typeof collectiveReviewLevel>
export type CollectiveFeedbackSummary = z.infer<typeof collectiveFeedbackSummary>
