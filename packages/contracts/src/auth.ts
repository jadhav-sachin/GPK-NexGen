import { z } from 'zod'
import { id, sourceId, timestamp, language } from './common.js'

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
const email = z.email().max(254)
const password = z.string().min(8).max(128)
const redirectTo = z.string().min(1).max(512).optional()
export const otpCode = z.string().trim().regex(/^\d{6}$/)
export const verificationToken = z.string().min(16).max(256)
export const authPortal = z.enum(['citizen', 'staff'])

export const otpSent = z.strictObject({
  accepted: z.literal(true),
  expiresInSeconds: z.int().positive(),
  resendAfterSeconds: z.int().positive(),
})
export const otpVerified = z.strictObject({
  verificationToken,
  expiresInSeconds: z.int().positive(),
})

export const signUpStartBody = z.strictObject({ email })
export const signUpVerifyOtpBody = z.strictObject({ email, otp: otpCode })
export const signUpCompleteBody = z.strictObject({ email, verificationToken, password })
export const recoverVerifyOtpBody = z.strictObject({ email, otp: otpCode })

export const signUpBody = z.strictObject({ email, password, preferredLanguage: language.default('en'), redirectTo })
export const signInBody = z.strictObject({
  email,
  password: z.string().min(1).max(128),
  portal: authPortal.optional(),
})
export const recoverBody = z.strictObject({ email, redirectTo })
export const recoverAccepted = z.strictObject({
  accepted: z.literal(true),
  expiresInSeconds: z.int().positive().optional(),
  resendAfterSeconds: z.int().positive().optional(),
})
export const resetBody = z.union([
  z.strictObject({ email, verificationToken, password }),
  z.strictObject({ email, tokenHash: z.string().min(1).max(512), password }),
])
export const signedIn = z.strictObject({ session, accessToken: z.string().min(1), refreshToken: z.string().min(1) })
export const signedUp = z.discriminatedUnion('confirmationRequired', [
  signedIn.extend({ confirmationRequired: z.literal(false) }),
  z.strictObject({ confirmationRequired: z.literal(true), session: z.null(), accessToken: z.null(), refreshToken: z.null() }),
])
