import { z } from 'zod'
import { id, mutation, sourceId, status, text, timestamp, version } from './common.js'

export const hotspotPatternType = z.enum([
  'RECURRING_HOTSPOT',
  'SIMULTANEOUS_DUPLICATE_CLUSTER',
  'MIXED',
])

export const hotspotCitation = z.strictObject({
  grievanceId: id,
  reference: sourceId,
  broadLocation: text,
  submittedAt: timestamp,
  status,
  resolvedAt: timestamp.nullable(),
})

export const rootCauseHypothesis = z.strictObject({
  title: z.string().trim().min(1).max(200),
  rationale: text,
  uncertaintyNote: text,
  // Suspected causes are never presented as proven.
  confidence: z.enum(['LOW', 'MEDIUM']),
})

export const preventiveRecommendation = z.strictObject({
  recommendationId: id,
  hotspotId: id,
  title: z.string().trim().min(1).max(200),
  inspectionScope: text,
  rationale: text,
  status: z.enum(['PROPOSED', 'APPROVED', 'DISMISSED']),
  reviewedBy: id.nullable(),
  reviewReason: text.nullable(),
  reviewedAt: timestamp.nullable(),
  version,
})

export const recurringHotspot = z.strictObject({
  hotspotId: id,
  categoryId: sourceId.nullable(),
  departmentId: sourceId.nullable(),
  broadLocation: z.string().trim().min(1).max(500),
  patternType: hotspotPatternType,
  recurrenceCount: z.int().nonnegative(),
  duplicateClusterCount: z.int().nonnegative(),
  distinctIncidentCount: z.int().nonnegative(),
  spanDays: z.number().nonnegative(),
  citations: z.array(hotspotCitation).max(50),
  distinctionExplanation: text,
  rootCauseHypotheses: z.array(rootCauseHypothesis).max(6),
  uncertaintySummary: text,
  provider: z.enum(['GEMINI', 'DETERMINISTIC']),
  recommendations: z.array(preventiveRecommendation).max(10),
  analyzedAt: timestamp,
})

export const analyzeHotspotsInput = z.strictObject({
  recurrenceWindowDays: z.number().min(7).max(365).optional(),
  duplicateWindowDays: z.number().min(1).max(30).optional(),
})

export const reviewRecommendationInput = mutation.extend({
  decision: z.enum(['APPROVE', 'DISMISS']),
  reason: text,
})

export type HotspotPatternType = z.infer<typeof hotspotPatternType>
export type HotspotCitation = z.infer<typeof hotspotCitation>
export type RootCauseHypothesis = z.infer<typeof rootCauseHypothesis>
export type PreventiveRecommendation = z.infer<typeof preventiveRecommendation>
export type RecurringHotspot = z.infer<typeof recurringHotspot>
export type AnalyzeHotspotsInput = z.infer<typeof analyzeHotspotsInput>
export type ReviewRecommendationInput = z.infer<typeof reviewRecommendationInput>
