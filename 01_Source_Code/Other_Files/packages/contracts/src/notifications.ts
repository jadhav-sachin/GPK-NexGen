import { z } from 'zod'
import { id, timestamp, version } from './common.js'

export const notificationKey = z.enum([
  'grievance.submitted', 'grievance.review', 'grievance.assigned', 'grievance.inProgress',
  'grievance.resolved', 'grievance.closed', 'grievance.reopened', 'grievance.escalated',
])
export const notification = z.strictObject({
  notificationId: id, eventId: id, key: notificationKey, channel: z.literal('IN_APP'),
  parameters: z.strictObject({ grievanceId: id, resolutionVersion: version.optional() }),
  createdAt: timestamp, readAt: timestamp.nullable(), version,
})
export type Notification = z.infer<typeof notification>
