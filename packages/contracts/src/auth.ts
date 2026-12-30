import { z } from 'zod'
import { id, sourceId, timestamp, language } from './common.js'

export const role = z.enum(['citizen', 'officer', 'admin'])
export const operationalLevel = z.enum(['DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER'])
export type OperationalLevel = z.infer<typeof operationalLevel>
export const profile = z.discriminatedUnion('role', [
  z.strictObject({
    userId: id,
    role: z.literal('citizen'),
    departmentId: z.null(),
    profileComplete: z.boolean().optional(),
  }),
  z.strictObject({
    userId: id,
    role: z.literal('officer'),
    departmentId: sourceId,
    operationalLevel: operationalLevel.optional(),
    displayName: z.string().nullable().optional(),
  }),
  z.strictObject({
    userId: id,
    role: z.literal('admin'),
    departmentId: sourceId.nullable(),
    operationalLevel: operationalLevel.optional(),
    displayName: z.string().nullable().optional(),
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

export const citizenProfileDetails = z.strictObject({
  userId: id,
  role,
  displayName: z.string().trim().max(120).nullable(),
  email: z.string().email().nullable(),
  emailVerified: z.boolean(),
  phone: z.string().trim().max(32).nullable(),
  locality: z.string().trim().max(200).nullable(),
  address: z.string().trim().max(300).nullable().optional(),
  city: z.string().trim().max(120).nullable(),
  district: z.string().trim().max(120).nullable().optional(),
  state: z.string().trim().max(120).nullable().optional(),
  pinCode: z.string().trim().max(12).nullable().optional(),
  profileComplete: z.boolean().optional(),
  preferredLanguage: language,
  createdAt: timestamp.nullable(),
})

export const updateProfileBody = z.strictObject({
  displayName: z.string().trim().min(1).max(120).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  locality: z.string().trim().max(200).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  district: z.string().trim().max(120).nullable().optional(),
  state: z.string().trim().max(120).nullable().optional(),
  pinCode: z.string().trim().max(12).nullable().optional(),
  preferredLanguage: language.optional(),
})

export const changePasswordBody = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
})

export type CitizenProfileDetails = z.infer<typeof citizenProfileDetails>
export type UpdateProfileBody = z.infer<typeof updateProfileBody>
