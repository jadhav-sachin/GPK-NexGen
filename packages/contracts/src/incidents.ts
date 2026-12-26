import { z } from 'zod'
import { id, mutation, text, version } from './common.js'

export const incident = z.strictObject({
  incidentId: id, version, members: z.array(z.strictObject({
    grievanceId: id, state: z.enum(['CANDIDATE', 'CONFIRMED', 'REJECTED']),
  })),
})
export const membershipDecision = mutation.extend({
  decision: z.enum(['CONFIRM', 'REJECT']), reason: text,
})
