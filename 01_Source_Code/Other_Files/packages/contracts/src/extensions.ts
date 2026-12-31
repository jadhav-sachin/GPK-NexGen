import { z } from 'zod'
import { id, mutation, priority, sourceId, text, timestamp, version } from './common.js'
import { dispatchKind } from './dispatch.js'

// --- X03: Department Dependencies and Hand-off Loops ---

export const taskStatus = z.enum([
  'OPEN',
  'BLOCKED',
  'IN_PROGRESS',
  'COMPLETED',
  'LOOP_INTERVENTION',
])
export type TaskStatus = z.infer<typeof taskStatus>

export const departmentTaskTransfer = z.strictObject({
  transferId: id,
  taskId: id,
  fromDepartmentId: sourceId,
  toDepartmentId: sourceId,
  reason: text,
  progressNote: text.nullable(),
  actorRole: z.enum(['officer', 'admin', 'AI_SYSTEM']),
  actorId: sourceId,
  loopDetected: z.boolean(),
  createdAt: timestamp,
})
export type DepartmentTaskTransfer = z.infer<typeof departmentTaskTransfer>

export const departmentTask = z.strictObject({
  taskId: id,
  grievanceId: id,
  title: text,
  departmentId: sourceId,
  owner: sourceId.nullable(),
  dueAt: timestamp.nullable(),
  status: taskStatus,
  required: z.boolean(),
  dependsOnTaskIds: z.array(id),
  loopDetected: z.boolean(),
  loopSeniorAlerted: z.boolean(),
  progressNote: text.nullable(),
  version,
  createdAt: timestamp,
  updatedAt: timestamp,
  transfers: z.array(departmentTaskTransfer).optional(),
})
export type DepartmentTask = z.infer<typeof departmentTask>

export const createDepartmentTask = z.strictObject({
  title: text,
  departmentId: sourceId,
  owner: sourceId.optional(),
  dueAt: timestamp.optional(),
  required: z.boolean().default(true),
  dependsOnTaskIds: z.array(id).max(20).default([]),
  idempotencyKey: id,
})
export type CreateDepartmentTask = z.infer<typeof createDepartmentTask>

export const updateDepartmentTaskStatus = mutation.extend({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'COMPLETED']),
  progressNote: text.optional(),
})
export type UpdateDepartmentTaskStatus = z.infer<typeof updateDepartmentTaskStatus>

export const transferDepartmentTask = mutation.extend({
  toDepartmentId: sourceId,
  toOwner: sourceId.optional(),
  reason: text,
  progressNote: text.optional(),
})
export type TransferDepartmentTask = z.infer<typeof transferDepartmentTask>

// --- X07: Reopening and Escalating Missed Deadlines ---

export const escalationLevel = z.enum(['DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER'])
export type EscalationLevel = z.infer<typeof escalationLevel>

export const escalationTrigger = z.enum(['DISPUTE', 'MISSED_DEADLINE', 'MANUAL_CHECK'])
export type EscalationTrigger = z.infer<typeof escalationTrigger>

export const escalationEvent = z.strictObject({
  eventId: id,
  grievanceId: id,
  level: escalationLevel,
  trigger: escalationTrigger,
  ownerRole: escalationLevel,
  ownerLabel: sourceId,
  ownerUserId: id.nullable().optional(),
  deadlineAt: timestamp.nullable(),
  workOrderId: id.nullable(),
  receiptId: id.nullable(),
  simulated: z.literal(true),
  reason: text,
  createdAt: timestamp,
})
export type EscalationEvent = z.infer<typeof escalationEvent>

export const escalationState = z.strictObject({
  grievanceId: id,
  currentLevel: escalationLevel,
  currentOwnerRole: escalationLevel,
  currentOwnerLabel: sourceId,
  currentOwnerUserId: id.nullable().optional(),
  nextDeadlineAt: timestamp.nullable(),
  disputeReopenCount: z.int().nonnegative(),
  requiresHumanIntervention: z.boolean(),
  humanInterventionReason: text.nullable(),
  originalDueAt: timestamp.nullable(),
  originalSubmittedAt: timestamp,
  escalationHistory: z.array(escalationEvent),
  version,
  updatedAt: timestamp,
})
export type EscalationState = z.infer<typeof escalationState>

export const checkEscalationRequest = z.strictObject({
  idempotencyKey: id,
  reason: text.optional(),
})
export type CheckEscalationRequest = z.infer<typeof checkEscalationRequest>

// --- Simulated Clock ---

export const simulatedClockState = z.strictObject({
  now: timestamp,
  offsetSeconds: z.int(),
})
export type SimulatedClockState = z.infer<typeof simulatedClockState>

export const advanceClockRequest = z.strictObject({
  advanceSeconds: z.int().min(1).max(31_536_000).optional(),
  reset: z.boolean().optional(),
})
export type AdvanceClockRequest = z.infer<typeof advanceClockRequest>

// --- Priority & Work Order History ---

export const priorityOverrideResult = z.strictObject({
  grievanceId: id,
  priority,
  version,
})
export type PriorityOverrideResult = z.infer<typeof priorityOverrideResult>

export const workOrderHistoryItem = z.strictObject({
  workOrderId: id,
  grievanceId: id,
  action: dispatchKind,
  simulated: z.literal(true),
  dispatchChannel: sourceId,
  status: z.enum(['PENDING', 'SENT', 'COMPLETED', 'FAILED']),
  receipt: z.strictObject({ receiptId: id, outcome: text, at: timestamp }).nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
})
export type WorkOrderHistoryItem = z.infer<typeof workOrderHistoryItem>
