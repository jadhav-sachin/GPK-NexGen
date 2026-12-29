import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Authenticator, Language, Session } from '@nivaran/contracts'
import { isApprovedRecoveryEmail, sanitizeRedirectUrl } from './authorization.js'
import { toSession, type TrustedPrincipal } from './identity.js'
import { createJwtVerifier, type JwtVerifier } from './jwt.js'
import type { ProfileRepository } from './repository.js'

const OTP_EXPIRY_SECONDS = 300
const OTP_RESEND_COOLDOWN_SECONDS = 60
const OTP_MAX_ATTEMPTS = 5
const VERIFICATION_TOKEN_TTL_SECONDS = 600

type OtpPurpose = 'signup' | 'recovery'

type OtpChallengeState = {
  expiresAtMs: number
  resendAvailableAtMs: number
  attempts: number
}

type VerifiedChallengeEntry = {
  readonly purpose: OtpPurpose
  readonly email: string
  readonly userId: string
  readonly accessToken: string
  readonly refreshToken: string
  readonly expiresAtMs: number
}

function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export class AuthServiceError extends Error {
  constructor(
    public readonly code:
      | 'UNAUTHENTICATED'
      | 'FORBIDDEN'
      | 'VALIDATION'
      | 'CONFLICT'
      | 'RATE_LIMITED'
      | 'DEPENDENCY_UNAVAILABLE',
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message)
  }
}

export type SupabaseAuthGateway = {
  signUp(input: { email: string; password: string; emailRedirectTo?: string }): Promise<{
    userId: string | null
    accessToken: string | null
    refreshToken: string | null
    confirmationRequired: boolean
  }>
  signInWithPassword(input: { email: string; password: string }): Promise<{
    userId: string
    accessToken: string
    refreshToken: string
  }>
  signOutLocal(accessToken: string): Promise<void>
  completeRecovery(email: string, tokenHash: string, password: string): Promise<void>
  resetPasswordForEmail(email: string, redirectTo?: string): Promise<void>
  sendSignUpOtp?(email: string): Promise<void>
  verifySignUpOtp?(email: string, otp: string): Promise<{
    userId: string
    accessToken: string
    refreshToken: string
  }>
  verifyRecoveryOtp?(email: string, otp: string): Promise<{
    userId: string
    accessToken: string
    refreshToken: string
  }>
  updatePassword?(accessToken: string, password: string): Promise<void>
  hasVerifiedMfaFactor?(accessToken: string): Promise<boolean>
}

export function createSupabaseAuthGateway(
  client: () => SupabaseClient,
  supabaseUrl: string,
  supabaseAnonKey: string,
): SupabaseAuthGateway {
  const baseUrl = supabaseUrl.replace(/\/$/, '')

  async function updateUserPassword(accessToken: string, password: string): Promise<void> {
    const response = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      if (response.status >= 500) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
      }
      if (response.status === 429) {
        throw new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait and try again.')
      }
      if (response.status === 401 || response.status === 403) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Verification session expired. Please verify again.')
      }
      throw new AuthServiceError('VALIDATION', 'Password update failed')
    }
  }

  function mapSupabaseOtpError(error: { status?: number | undefined }): AuthServiceError {
    if (error.status === 429) {
      return new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait and try again.')
    }
    if (error.status && error.status >= 500) {
      return new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
    }
    return new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
  }

  return {
    async signUp({ email, password, emailRedirectTo }) {
      const { data, error } = await client().auth.signUp({
        email,
        password,
        ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
      })
      if (error) {
        if (error.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait and try again.')
        }
        if (error.status && error.status >= 500) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
        }
        throw new AuthServiceError('VALIDATION', 'Unable to complete sign-up')
      }
      return {
        userId: data.user?.id ?? null,
        accessToken: data.session?.access_token ?? null,
        refreshToken: data.session?.refresh_token ?? null,
        confirmationRequired: !data.session,
      }
    },
    async sendSignUpOtp(email: string) {
      const { error } = await client().auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      })
      if (error) {
        if (error.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait before requesting another code.')
        }
        if (error.status && error.status >= 500) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Verification email service unavailable')
        }
        throw new AuthServiceError('VALIDATION', 'Unable to send verification code')
      }
    },
    async verifySignUpOtp(email: string, otp: string) {
      const { data, error } = await client().auth.verifyOtp({
        email,
        token: otp,
        type: 'email',
      })
      if (error || !data.session || !data.user) {
        throw mapSupabaseOtpError(error ?? {})
      }
      if (data.user.email?.toLowerCase() !== email) {
        await this.signOutLocal(data.session.access_token).catch(() => {})
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
      }
      return {
        userId: data.user.id,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      }
    },
    async signInWithPassword({ email, password }) {
      const { data, error } = await client().auth.signInWithPassword({ email, password })
      if (error || !data.session || !data.user) {
        if (error?.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many attempts. Please wait and try again.')
        }
        if (error?.status && error.status >= 500) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
        }
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid email or password')
      }
      return {
        userId: data.user.id,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      }
    },
    async signOutLocal(accessToken: string) {
      const response = await fetch(`${baseUrl}/auth/v1/logout?scope=local`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok && response.status !== 204 && response.status !== 401) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Unable to complete sign-out')
      }
    },
    async completeRecovery(email, tokenHash, password) {
      const isolated = client()
      const { data, error } = await isolated.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
      if (error || !data.session || data.user?.email?.toLowerCase() !== email) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired recovery link')
      }
      try {
        const changed = await isolated.auth.updateUser({ password })
        if (changed.error) throw new AuthServiceError('VALIDATION', 'Password update failed')
      } finally {
        await isolated.auth.signOut({ scope: 'local' })
      }
    },
    async resetPasswordForEmail(email: string, redirectTo?: string) {
      const { error } = await client().auth.resetPasswordForEmail(
        email,
        redirectTo ? { redirectTo } : undefined,
      )
      if (error) {
        if (error.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait before requesting another code.')
        }
        if (error.status && error.status >= 500) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Recovery service unavailable')
        }
        throw new AuthServiceError('VALIDATION', 'Unable to process recovery request')
      }
    },
    async verifyRecoveryOtp(email: string, otp: string) {
      const { data, error } = await client().auth.verifyOtp({
        email,
        token: otp,
        type: 'recovery',
      })
      if (error || !data.session || !data.user) {
        throw mapSupabaseOtpError(error ?? {})
      }
      if (data.user.email?.toLowerCase() !== email) {
        await this.signOutLocal(data.session.access_token).catch(() => {})
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
      }
      return {
        userId: data.user.id,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      }
    },
    updatePassword: updateUserPassword,
    async hasVerifiedMfaFactor(accessToken: string) {
      const response = await fetch(`${baseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) return false
      const user = (await response.json()) as { factors?: Array<{ status?: string }> }
      return Array.isArray(user.factors) && user.factors.some(f => f?.status === 'verified')
    },
  }
}

export type SupabaseAuthServiceOptions = {
  supabaseUrl: string
  webOrigin: string
  profiles: ProfileRepository
  gateway?: SupabaseAuthGateway
  jwtVerifier?: JwtVerifier
  allowedRecoveryEmails?: ReadonlySet<string>
  now?: () => number
}

export type AuthService = Authenticator & {
  authenticatePrincipal(bearerToken: string): Promise<TrustedPrincipal | null>
  signUpCitizen(input: {
    email: string
    password: string
    preferredLanguage?: Language
    redirectTo?: string
  }): Promise<{
    confirmationRequired: boolean
    session: Session | null
    accessToken: string | null
    refreshToken: string | null
  }>
  sendSignUpOtp(input: { email: string }): Promise<{
    accepted: true
    expiresInSeconds: number
    resendAfterSeconds: number
  }>
  verifySignUpOtp(input: { email: string; otp: string }): Promise<{
    verificationToken: string
    expiresInSeconds: number
  }>
  completeSignUp(input: { email: string; verificationToken: string; password: string }): Promise<{
    session: Session
    accessToken: string
    refreshToken: string
  }>
  signIn(input: { email: string; password: string; portal?: 'citizen' | 'staff' | undefined }): Promise<{
    session: Session
    accessToken: string
    refreshToken: string
  }>
  signOut(accessToken: string): Promise<void>
  completeRecovery(
    input:
      | { email: string; verificationToken: string; password: string }
      | { email: string; tokenHash: string; password: string },
  ): Promise<void>
  verifyRecoveryOtp(input: { email: string; otp: string }): Promise<{
    verificationToken: string
    expiresInSeconds: number
  }>
  requestPasswordRecovery(input: { email: string; redirectTo?: string }): Promise<{
    accepted: true
    expiresInSeconds: number
    resendAfterSeconds: number
  }>
}

export function createAuthService(options: SupabaseAuthServiceOptions): AuthService {
  const verifier = options.jwtVerifier ?? createJwtVerifier({ supabaseUrl: options.supabaseUrl })
  const recoveryAllowlist = new Set(
    [...(options.allowedRecoveryEmails ?? [])].map(e => e.trim().toLowerCase()),
  )
  const now = options.now ?? (() => Date.now())

  const challenges = new Map<string, OtpChallengeState>()
  const verifiedTokens = new Map<string, VerifiedChallengeEntry>()

  function challengeKey(purpose: OtpPurpose, email: string): string {
    return `${purpose}:${email}`
  }

  function pruneExpired(): void {
    const current = now()
    for (const [key, state] of challenges) {
      if (current > state.expiresAtMs && current > state.resendAvailableAtMs) {
        challenges.delete(key)
      }
    }
    for (const [hash, entry] of verifiedTokens) {
      if (current > entry.expiresAtMs) {
        verifiedTokens.delete(hash)
      }
    }
  }

  function checkResendCooldown(purpose: OtpPurpose, email: string): void {
    pruneExpired()
    const current = now()
    const existing = challenges.get(challengeKey(purpose, email))
    if (existing && current < existing.resendAvailableAtMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resendAvailableAtMs - current) / 1000))
      throw new AuthServiceError(
        'RATE_LIMITED',
        'Please wait before requesting another code',
        retryAfterSeconds,
      )
    }
  }

  function recordChallengeSent(purpose: OtpPurpose, email: string): void {
    const current = now()
    challenges.set(challengeKey(purpose, email), {
      expiresAtMs: current + OTP_EXPIRY_SECONDS * 1000,
      resendAvailableAtMs: current + OTP_RESEND_COOLDOWN_SECONDS * 1000,
      attempts: 0,
    })
  }

  function assertChallengeVerifiable(purpose: OtpPurpose, email: string): OtpChallengeState {
    const key = challengeKey(purpose, email)
    const state = challenges.get(key)
    if (!state) {
      pruneExpired()
      throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
    }
    if (now() > state.expiresAtMs) {
      challenges.delete(key)
      pruneExpired()
      throw new AuthServiceError('UNAUTHENTICATED', 'Verification code has expired. Please request a new code.')
    }
    if (state.attempts >= OTP_MAX_ATTEMPTS) {
      throw new AuthServiceError('RATE_LIMITED', 'Too many failed attempts. Please request a new code.')
    }
    return state
  }

  function issueVerificationToken(
    purpose: OtpPurpose,
    email: string,
    verified: { userId: string; accessToken: string; refreshToken: string },
  ): { verificationToken: string; expiresInSeconds: number } {
    // Invalidate any prior unused tokens for the same purpose + email.
    for (const [hash, entry] of verifiedTokens) {
      if (entry.purpose === purpose && entry.email === email) {
        verifiedTokens.delete(hash)
      }
    }
    const raw = randomBytes(32).toString('base64url')
    verifiedTokens.set(hashVerificationToken(raw), {
      purpose,
      email,
      userId: verified.userId,
      accessToken: verified.accessToken,
      refreshToken: verified.refreshToken,
      expiresAtMs: now() + VERIFICATION_TOKEN_TTL_SECONDS * 1000,
    })
    return { verificationToken: raw, expiresInSeconds: VERIFICATION_TOKEN_TTL_SECONDS }
  }

  function requireVerifiedToken(purpose: OtpPurpose, email: string, rawToken: string): VerifiedChallengeEntry {
    pruneExpired()
    const hash = hashVerificationToken(rawToken)
    const entry = verifiedTokens.get(hash)
    if (!entry || entry.purpose !== purpose || entry.email !== email || now() > entry.expiresAtMs) {
      throw new AuthServiceError('UNAUTHENTICATED', 'Verification session is invalid or expired. Please verify again.')
    }
    return entry
  }

  function requireGateway(): SupabaseAuthGateway {
    if (!options.gateway) {
      throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication provider unavailable')
    }
    return options.gateway
  }

  async function authenticatePrincipal(bearerToken: string): Promise<TrustedPrincipal | null> {
    if (!bearerToken) return null
    const claims = await verifier.verify(bearerToken)
    if (!claims) return null
    const profile = await options.profiles.findByUserId(claims.userId)
    if (!profile || !profile.active) return null
    return { profile, expiresAt: claims.expiresAt }
  }

  return {
    authenticatePrincipal,
    async authenticate(bearerToken: string): Promise<Session | null> {
      const principal = await authenticatePrincipal(bearerToken)
      return principal ? toSession(principal) : null
    },
    async signUpCitizen(input) {
      const safeRedirect = sanitizeRedirectUrl(input.redirectTo, options.webOrigin)
      if (!safeRedirect) {
        throw new AuthServiceError('VALIDATION', 'Invalid redirect destination')
      }
      const gateway = requireGateway()
      const result = await gateway.signUp({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        emailRedirectTo: safeRedirect,
      })
      if (!result.userId) {
        return {
          confirmationRequired: true,
          session: null,
          accessToken: null,
          refreshToken: null,
        }
      }
      // Server-side citizen provisioning ONLY; client cannot specify role or department.
      const profile = await options.profiles.provisionCitizen(result.userId, input.preferredLanguage ?? 'en')
      if (!result.accessToken) {
        return {
          confirmationRequired: true,
          session: null,
          accessToken: null,
          refreshToken: null,
        }
      }
      const principal = await authenticatePrincipal(result.accessToken)
      if (!principal || principal.profile.userId !== profile.userId) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Issued session failed verification')
      }
      return {
        confirmationRequired: false,
        session: toSession(principal),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    },
    async sendSignUpOtp(input) {
      const normalizedEmail = input.email.trim().toLowerCase()
      checkResendCooldown('signup', normalizedEmail)
      const gateway = requireGateway()
      if (!gateway.sendSignUpOtp) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'OTP registration unavailable')
      }
      await gateway.sendSignUpOtp(normalizedEmail)
      recordChallengeSent('signup', normalizedEmail)
      return {
        accepted: true,
        expiresInSeconds: OTP_EXPIRY_SECONDS,
        resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
      }
    },
    async verifySignUpOtp(input) {
      const normalizedEmail = input.email.trim().toLowerCase()
      const state = assertChallengeVerifiable('signup', normalizedEmail)
      const gateway = requireGateway()
      if (!gateway.verifySignUpOtp) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'OTP registration unavailable')
      }
      let verified: { userId: string; accessToken: string; refreshToken: string }
      try {
        verified = await gateway.verifySignUpOtp(normalizedEmail, input.otp.trim())
      } catch (error) {
        if (state && error instanceof AuthServiceError && error.code === 'UNAUTHENTICATED') {
          state.attempts += 1
        }
        throw error
      }
      // Consume challenge immediately so the same OTP cannot be replayed.
      challenges.delete(challengeKey('signup', normalizedEmail))

      // Prevent registration OTP from overwriting any existing citizen, officer, admin, or inactive account.
      const exists = await options.profiles.existsByUserId(verified.userId)
      if (exists) {
        await gateway.signOutLocal(verified.accessToken).catch(() => {})
        throw new AuthServiceError('CONFLICT', 'An account with this email already exists. Please sign in.')
      }

      return issueVerificationToken('signup', normalizedEmail, verified)
    },
    async completeSignUp(input) {
      const normalizedEmail = input.email.trim().toLowerCase()
      const tokenHash = hashVerificationToken(input.verificationToken)
      const entry = requireVerifiedToken('signup', normalizedEmail, input.verificationToken)
      const gateway = requireGateway()
      if (!gateway.updatePassword) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Password setup unavailable')
      }

      // Guard again against race conditions / existing accounts before setting password.
      if (await options.profiles.existsByUserId(entry.userId)) {
        verifiedTokens.delete(tokenHash)
        await gateway.signOutLocal(entry.accessToken).catch(() => {})
        throw new AuthServiceError('CONFLICT', 'An account with this email already exists. Please sign in.')
      }

      try {
        await gateway.updatePassword(entry.accessToken, input.password)
      } catch (error) {
        // Consume token if the session itself expired or failed auth; allow retry on weak-password validation.
        if (!(error instanceof AuthServiceError && error.code === 'VALIDATION')) {
          verifiedTokens.delete(tokenHash)
        }
        throw error
      }

      verifiedTokens.delete(tokenHash)
      challenges.delete(challengeKey('signup', normalizedEmail))

      // Server-side citizen role ONLY with app default language ('en').
      const profile = await options.profiles.provisionCitizen(entry.userId, 'en')
      const principal = await authenticatePrincipal(entry.accessToken)
      if (!principal || principal.profile.userId !== profile.userId) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Issued session failed verification')
      }
      return {
        session: toSession(principal),
        accessToken: entry.accessToken,
        refreshToken: entry.refreshToken,
      }
    },
    async signIn(input) {
      const gateway = requireGateway()
      const result = await gateway.signInWithPassword({
        email: input.email.trim().toLowerCase(),
        password: input.password,
      })
      const claims = await verifier.verify(result.accessToken)
      if (!claims) {
        await gateway.signOutLocal(result.accessToken).catch(() => {})
        throw new AuthServiceError('UNAUTHENTICATED', 'Issued session failed verification')
      }
      let principal = await authenticatePrincipal(result.accessToken)
      if (!principal) {
        const existing = await options.profiles.findByUserId(claims.userId)
        if (existing && !existing.active) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Account is deactivated')
        }
        // Check deactivated row via existsByUserId so inactive accounts are never re-provisioned.
        if (await options.profiles.existsByUserId(claims.userId)) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Account is deactivated')
        }
        // Auto-provision citizen profile for verified Supabase users without a profile row.
        // Never grants officer or admin roles.
        const profile = await options.profiles.provisionCitizen(claims.userId, 'en')
        if (!profile.active) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Account is deactivated')
        }
        principal = { profile, expiresAt: claims.expiresAt }
      }

      // Portal gate only restricts access — never grants or alters trusted backend roles.
      if (input.portal === 'staff' && principal.profile.role === 'citizen') {
        await gateway.signOutLocal(result.accessToken).catch(() => {})
        throw new AuthServiceError('FORBIDDEN', 'Staff or administrator access required')
      }

      // Preserve privileged MFA requirements: never accept an aal1 session when MFA is enrolled.
      if (
        (principal.profile.role === 'officer' || principal.profile.role === 'admin') &&
        claims.aal !== 'aal2' &&
        gateway.hasVerifiedMfaFactor
      ) {
        const mfaEnrolled = await gateway.hasVerifiedMfaFactor(result.accessToken)
        if (mfaEnrolled) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Multi-factor authentication verification required')
        }
      }

      return {
        session: toSession(principal),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    },
    async signOut(accessToken: string) {
      if (!accessToken) throw new AuthServiceError('UNAUTHENTICATED', 'Missing session token')
      await requireGateway().signOutLocal(accessToken)
    },
    async verifyRecoveryOtp(input) {
      const normalizedEmail = input.email.trim().toLowerCase()
      const state = assertChallengeVerifiable('recovery', normalizedEmail)
      if (!isApprovedRecoveryEmail(normalizedEmail, recoveryAllowlist)) {
        if (state) state.attempts += 1
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
      }
      const gateway = requireGateway()
      if (!gateway.verifyRecoveryOtp) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'OTP recovery unavailable')
      }
      let verified: { userId: string; accessToken: string; refreshToken: string }
      try {
        verified = await gateway.verifyRecoveryOtp(normalizedEmail, input.otp.trim())
      } catch (error) {
        if (state && error instanceof AuthServiceError && error.code === 'UNAUTHENTICATED') {
          state.attempts += 1
        }
        throw error
      }
      // Consume challenge immediately so the recovery OTP cannot be replayed.
      challenges.delete(challengeKey('recovery', normalizedEmail))
      return issueVerificationToken('recovery', normalizedEmail, verified)
    },
    async completeRecovery(input) {
      const normalizedEmail = input.email.trim().toLowerCase()
      if (!isApprovedRecoveryEmail(normalizedEmail, recoveryAllowlist)) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired recovery credential')
      }
      const gateway = requireGateway()

      if ('verificationToken' in input) {
        const tokenHash = hashVerificationToken(input.verificationToken)
        const entry = requireVerifiedToken('recovery', normalizedEmail, input.verificationToken)
        // Consume immediately so reused recovery credentials always fail.
        verifiedTokens.delete(tokenHash)
        if (!gateway.updatePassword) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Password recovery unavailable')
        }
        try {
          await gateway.updatePassword(entry.accessToken, input.password)
        } finally {
          await gateway.signOutLocal(entry.accessToken).catch(() => {})
          // Invalidate any remaining recovery tokens & challenges for this email.
          for (const [hash, candidate] of verifiedTokens) {
            if (candidate.purpose === 'recovery' && candidate.email === normalizedEmail) {
              verifiedTokens.delete(hash)
            }
          }
          challenges.delete(challengeKey('recovery', normalizedEmail))
        }
        return
      }

      await gateway.completeRecovery(normalizedEmail, input.tokenHash, input.password)
    },
    async requestPasswordRecovery(input) {
      const safeRedirect = sanitizeRedirectUrl(input.redirectTo, options.webOrigin)
      if (!safeRedirect) {
        throw new AuthServiceError('VALIDATION', 'Invalid redirect destination')
      }
      const normalizedEmail = input.email.trim().toLowerCase()
      // Only dispatch recovery email to explicitly approved addresses.
      // Never contact placeholder directory emails or reveal account existence.
      if (!isApprovedRecoveryEmail(normalizedEmail, recoveryAllowlist)) {
        return {
          accepted: true,
          expiresInSeconds: OTP_EXPIRY_SECONDS,
          resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
        }
      }
      checkResendCooldown('recovery', normalizedEmail)
      await requireGateway().resetPasswordForEmail(normalizedEmail, safeRedirect)
      recordChallengeSent('recovery', normalizedEmail)
      return {
        accepted: true,
        expiresInSeconds: OTP_EXPIRY_SECONDS,
        resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
      }
    },
  }
}
