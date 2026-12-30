import { z } from 'zod'
import { sourceId, priority, text } from './common.js'

export const categoryPolicy = z.strictObject({
  categoryId: sourceId, category: text, subcategory: text, responsibleDepartmentId: sourceId,
  defaultAssignee: text, slaDays: z.int().positive(), defaultPriority: priority,
  sensitive: z.boolean(), identityHiding: z.boolean(), autoResolutionAllowed: z.boolean(),
  policyNote: text, policyVersion: sourceId,
})
export const department = z.strictObject({ departmentId: sourceId, departmentName: text })
export const reviewReason = z.enum([
  'SENSITIVE', 'IDENTITY_HIDING', 'UNKNOWN_POLICY', 'UNCERTAIN', 'CONFLICTING_EVIDENCE',
  'UNKNOWN_JURISDICTION', 'FAILED_ACTION', 'DISPUTE',
])
