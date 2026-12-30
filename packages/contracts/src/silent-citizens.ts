import { z } from 'zod'
import { id, priority, sourceId, status, timestamp, version } from './common.js'

export const silentReminder = z.strictObject({
  reminderId: id,
  grievanceId: id,
  reference: sourceId,
  status,
  priority,
  departmentId: sourceId.nullable(),
  resolutionVersion: version.nullable(),
  silentHours: z.number().nonnegative(),
  urgentHumanFlag: z.boolean(),
  silenceNeverImpliesAgreement: z.literal(true),
  createdAt: timestamp,
  acknowledgedAt: timestamp.nullable(),
})

export const scanSilentCitizensInput = z.strictObject({
  reminderAfterHours: z.number().min(0).max(720).optional(),
  urgentAfterHours: z.number().min(0).max(720).optional(),
})

export const scanSilentCitizensResult = z.strictObject({
  scannedCount: z.int().nonnegative(),
  remindersCreated: z.int().nonnegative(),
  urgentFlagsCreated: z.int().nonnegative(),
  silenceNeverImpliesAgreement: z.literal(true),
})

export type SilentReminder = z.infer<typeof silentReminder>
export type ScanSilentCitizensInput = z.infer<typeof scanSilentCitizensInput>
export type ScanSilentCitizensResult = z.infer<typeof scanSilentCitizensResult>
