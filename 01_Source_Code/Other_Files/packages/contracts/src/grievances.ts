import { z } from 'zod'
import { id, mutation, pagination, priority, sourceId, status, text, timestamp, version } from './common.js'
import { reviewReason } from './policy.js'

export const grievanceQuery = pagination.extend({
  status: status.optional(), priority: priority.optional(), departmentId: sourceId.optional(),
  search: z.string().trim().min(1).max(120).optional(),
})
export const grievance = z.strictObject({
  grievanceId: id, reference: sourceId, status, priority, categoryId: sourceId.nullable(),
  departmentId: sourceId.nullable(), summary: text.nullable(), submittedAt: timestamp,
  dueAt: timestamp.nullable(), version,
})
export const resolutionRecord = z.strictObject({
  resolutionVersion: version,
  actorKind: z.enum(['system', 'human']),
  receiptId: id.nullable(),
  evidence: text,
  resolution: text,
  policyVersion: sourceId,
  createdAt: timestamp,
})
export const feedbackOutcome = z.enum([
  'COMPLETELY_RESOLVED',
  'PARTIALLY_RESOLVED',
  'NOT_RESOLVED',
])
export const dissatisfactionReason = z.enum([
  'PROBLEM_STILL_EXISTS',
  'WORK_INCOMPLETE',
  'RECURRED',
  'WRONG_LOCATION',
  'INCORRECT_INFO',
  'EVIDENCE_MISMATCH',
  'OTHER',
])
export const feedbackRecord = z.strictObject({
  feedbackId: id,
  resolutionVersion: version,
  decision: z.enum(['CONFIRM', 'DISPUTE']),
  outcome: feedbackOutcome.nullable().optional(),
  rating: z.int().min(1).max(5).nullable().optional(),
  dissatisfactionReason: dissatisfactionReason.nullable().optional(),
  dissatisfactionNote: text.nullable().optional(),
  comment: text.nullable(),
  createdAt: timestamp,
})
export const routingReceipt = z.strictObject({
  workOrderId: id,
  receiptId: id,
  outcome: text,
  at: timestamp,
  simulated: z.literal(true),
})
export const staffAiEvidence = z.strictObject({
  sentiment: z.string().max(64).nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  policyVersion: sourceId.nullable(),
  reviewReason: reviewReason.nullable(),
  sensitive: z.boolean(),
  identityHiding: z.boolean(),
  identityProtected: z.boolean(),
})
export const grievanceDetail = grievance.extend({
  description: text, location: text.nullable(), assignee: text.nullable(),
  resolutionVersion: version.nullable(), resolution: text.nullable(),
  resolutionEvidence: text.nullable().optional(),
  receiptId: id.nullable().optional(),
  routingReceipt: routingReceipt.nullable().optional(),
  resolutions: z.array(resolutionRecord).optional(),
  feedback: z.array(feedbackRecord).optional(),
  staffEvidence: staffAiEvidence.optional(),
})
export const grievanceEvent = z.strictObject({
  eventId: id, grievanceId: id, previous: status.nullable(), status, at: timestamp,
})
export const feedback = z.strictObject({
  resolutionVersion: version,
  decision: z.enum(['CONFIRM', 'DISPUTE']),
  outcome: feedbackOutcome.optional(),
  rating: z.int().min(1).max(5).nullable().optional(),
  dissatisfactionReason: dissatisfactionReason.nullable().optional(),
  dissatisfactionNote: text.nullable().optional(),
  comment: text.optional(),
  idempotencyKey: id,
})
export type FeedbackOutcome = z.infer<typeof feedbackOutcome>
export type DissatisfactionReason = z.infer<typeof dissatisfactionReason>
export const review = z.strictObject({ reviewId: id, grievance, reason: reviewReason, version })
export const reviewDecision = mutation.extend({
  decision: z.enum(['APPROVE', 'REJECT_RECOMMENDATION']), reason: text,
})
export const assignment = mutation.extend({ departmentId: sourceId, assignee: text.optional(), reason: text })
export const resolution = mutation.extend({ evidence: text, resolution: text, workOrderId: id.optional() })
export const closure = mutation.extend({ reason: text })
export type Grievance = z.infer<typeof grievance>
export type Feedback = z.infer<typeof feedback>
