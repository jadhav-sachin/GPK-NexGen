import { z } from 'zod'
import { id, timestamp, version } from './common.js'

export const slaAlert = z.strictObject({
  alertId: id, grievanceId: id, kind: z.enum(['AT_RISK', 'OVERDUE', 'RECURRENCE']),
  createdAt: timestamp, acknowledgedAt: timestamp.nullable(), version,
})
