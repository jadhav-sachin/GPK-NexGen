import { z } from 'zod'
import { sourceId, status, timestamp } from './common.js'

export const analyticWindow = z.strictObject({
  scope: z.enum(['LIVE', 'HISTORICAL']), from: timestamp, to: timestamp,
  departmentId: sourceId.optional(),
}).refine(window => Date.parse(window.from) < Date.parse(window.to))
const count = z.int().nonnegative()
export const overview = z.strictObject({
  window: analyticWindow, total: count, byStatus: z.partialRecord(status, count),
  departments: z.array(z.strictObject({ departmentId: sourceId.nullable(), count })),
  pendingReviews: count, activeAlerts: count, incidents: count,
})
