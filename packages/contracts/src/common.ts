import { z } from 'zod'

export const id = z.uuid()
export const sourceId = z.string().trim().min(1).max(128)
export const timestamp = z.iso.datetime()
export const version = z.int().positive()
export const text = z.string().trim().min(1).max(4000)
export const language = z.enum(['en', 'hi', 'mr'])
export type Language = z.infer<typeof language>
export const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const status = z.enum([
  'SUBMITTED', 'ASSESSING', 'HUMAN_REVIEW', 'ASSIGNED', 'IN_PROGRESS',
  'RESOLVED', 'CLOSED', 'REOPENED',
])
export const mutation = z.strictObject({ idempotencyKey: id, expectedVersion: version })
export const success = <T extends z.ZodType>(data: T) => z.strictObject({
  data, meta: z.strictObject({ nextCursor: z.string().min(1).max(512).nullable() }).optional(),
})
export const pagination = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.int().min(1).max(100).default(20),
})
export const page = <T extends z.ZodType>(row: T) => success(z.array(row).max(100)).required({ meta: true })

export const errorStatus = {
  PAYLOAD_TOO_LARGE: 413, VALIDATION: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, RATE_LIMITED: 429, INTERNAL: 500, DEPENDENCY_UNAVAILABLE: 503,
} as const
export const errorCode = z.enum(Object.keys(errorStatus) as (keyof typeof errorStatus)[])
export type ErrorCode = z.infer<typeof errorCode>
export const errorEnvelope = z.strictObject({
  error: z.strictObject({
    code: errorCode, message: z.string().min(1).max(160), requestId: id,
    details: z.strictObject({ retryAfterSeconds: z.int().positive() }).optional(),
  }),
})
export type ErrorEnvelope = z.infer<typeof errorEnvelope>
export const healthResponse = success(z.strictObject({
  status: z.enum(['live', 'ready']),
}))
export type HealthResponse = z.infer<typeof healthResponse>
