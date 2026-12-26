import { z } from 'zod'
import { id, sourceId, timestamp } from './common.js'

export const role = z.enum(['citizen', 'officer', 'admin'])
export const profile = z.discriminatedUnion('role', [
  z.strictObject({ userId: id, role: z.literal('citizen'), departmentId: z.null() }),
  z.strictObject({ userId: id, role: z.literal('officer'), departmentId: sourceId }),
  z.strictObject({ userId: id, role: z.literal('admin'), departmentId: sourceId.nullable() }),
])
export const session = z.strictObject({ profile, expiresAt: timestamp })
export type Role = z.infer<typeof role>
export type Session = z.infer<typeof session>

// Implemented server-side in T04. Never hydrate a trusted role from a request body.
export interface Authenticator {
  authenticate(bearerToken: string): Promise<Session | null>
}
