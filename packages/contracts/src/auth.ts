import { z } from 'zod'
import { id, sourceId, timestamp, language } from './common.js'

export const role = z.enum(['citizen', 'officer', 'admin'])
export const operationalLevel = z.enum(['DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER'])
export type OperationalLevel = z.infer<typeof operationalLevel>
export const profile = z.discriminatedUnion('role', [
  z.strictObject({ userId: id, role: z.literal('citizen'), departmentId: z.null() }),
  z.strictObject({
    userId: id,
    role: z.literal('officer'),
    departmentId: sourceId,
    operationalLevel: operationalLevel.optional(),
  }),
  z.strictObject({
    userId: id,
    role: z.literal('admin'),
    departmentId: sourceId.nullable(),
    operationalLevel: operationalLevel.optional(),
  }),
])
export const session = z.strictObject({ profile, expiresAt: timestamp })
export type Role = z.infer<typeof role>
export type Session = z.infer<typeof session>

// Implemented server-side in T04. Never hydrate a trusted role from a request body.
export interface Authenticator {
  authenticate(bearerToken: string): Promise<Session | null>
}
const email = z.email().max(254)
const password = z.string().min(8).max(128)
const redirectTo = z.string().min(1).max(512).optional()
export const authPortal = z.enum(['citizen', 'staff'])
export const signUpBody = z.strictObject({ email, password, preferredLanguage: language.default('en'), redirectTo })
export const signInBody = z.strictObject({
  email,
  password: z.string().min(1).max(128),
  portal: authPortal.optional(),
})
export const recoverBody = z.strictObject({ email, redirectTo })
export const resetBody = z.strictObject({ email, tokenHash: z.string().min(1).max(512), password })
export const signedIn = z.strictObject({ session, accessToken: z.string().min(1), refreshToken: z.string().min(1) })
export const signedUp = z.discriminatedUnion('confirmationRequired', [
  signedIn.extend({ confirmationRequired: z.literal(false) }),
  z.strictObject({ confirmationRequired: z.literal(true), session: z.null(), accessToken: z.null(), refreshToken: z.null() }),
])
