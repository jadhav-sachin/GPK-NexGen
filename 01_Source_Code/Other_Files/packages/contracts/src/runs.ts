import { z } from 'zod'
import { id, sourceId, timestamp, version } from './common.js'
import { role } from './auth.js'
import { reviewReason } from './policy.js'

export const step = z.enum(['INTAKE', 'RETRIEVAL', 'PROPOSAL', 'POLICY', 'EXECUTION', 'MONITORING'])
export const runState = z.enum(['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RETRY'])
export const run = z.strictObject({
  runId: id, grievanceId: id.nullable(), conversationId: id.nullable(),
  state: runState, startedAt: timestamp, finishedAt: timestamp.nullable(),
  traceId: z.string().regex(/^[0-9a-f]{32}$/).nullable().optional(),
  traceUrl: z.string().url().max(300).nullable().optional(),
  policyVersion: sourceId.nullable().optional(),
}).refine(value => value.grievanceId !== null || value.conversationId !== null)
export const runEvent = z.strictObject({
  eventId: id, runId: id, sequence: version, step, state: runState,
  at: timestamp, reason: reviewReason.nullable(), evidenceIds: z.array(sourceId).max(5),
})
export const runEvents = z.strictObject({ events: z.array(runEvent).max(100), pollAfterMs: z.int().positive() })
export const auditEvent = z.strictObject({
  eventId: id, requestId: id, runId: id.nullable(), targetId: id, at: timestamp,
  actor: z.union([z.literal('AI_SYSTEM'), role]), action: sourceId, model: sourceId.nullable(),
  tool: sourceId.nullable(), confidence: z.number().min(0).max(1).nullable(),
  policyVersion: sourceId.nullable(), reason: reviewReason.nullable(),
  outcome: z.enum(['SUCCEEDED', 'DENIED', 'FAILED', 'REVIEW']),
  decisionSummary: z.string().min(1).max(240).optional(),
})
export type RunEvent = z.infer<typeof runEvent>
export type AuditEvent = z.infer<typeof auditEvent>
