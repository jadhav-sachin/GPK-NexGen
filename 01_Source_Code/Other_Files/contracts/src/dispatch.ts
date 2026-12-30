import { z } from 'zod'
import { id, mutation, text, timestamp } from './common.js'

export const dispatchKind = z.enum(['ROUTING', 'RESOLUTION', 'ESCALATION'])
export const workOrderRequest = mutation.extend({ action: dispatchKind })
export const workOrder = z.strictObject({
  workOrderId: id, grievanceId: id, action: dispatchKind, simulated: z.literal(true),
  status: z.enum(['PENDING', 'SENT', 'COMPLETED', 'FAILED']),
  receipt: z.strictObject({ receiptId: id, outcome: text, at: timestamp }).nullable(),
}).refine(order => order.status !== 'COMPLETED' || order.receipt !== null)
