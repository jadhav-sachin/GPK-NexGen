import type { SupabaseClient } from '@supabase/supabase-js'
import type { Authenticator, Language, Session } from '@nivaran/contracts'
import { isApprovedRecoveryEmail, sanitizeRedirectUrl } from './authorization.js'
import { toSession, type TrustedPrincipal } from './identity.js'
import { createJwtVerifier, type JwtVerifier } from './jwt.js'
import type { ProfileRepository } from './repository.js'

export class AuthServiceError extends Error {
  constructor(
    public readonly code:
      | 'UNAUTHENTICATED'
      | 'FORBIDDEN'
      | 'VALIDATION'
      | 'RATE_LIMITED'
      | 'DEPENDENCY_UNAVAILABLE',
    message: string,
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
  resetPasswordForEmail(email: string, redirectTo: string): Promise<void>
  hasVerifiedMfaFactor?(accessToken: string): Promise<boolean>
}

export function createSupabaseAuthGateway(
  client: () => SupabaseClient,
  supabaseUrl: string,
  supabaseAnonKey: string,
): SupabaseAuthGateway {
  const baseUrl = supabaseUrl.replace(/\/$/, '')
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
    async resetPasswordForEmail(email: string, redirectTo: string) {
      const { error } = await client().auth.resetPasswordForEmail(email, { redirectTo })
      if (error) {
        if (error.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests. Please wait and try again.')
        }
        if (error.status && error.status >= 500) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Recovery service unavailable')
        }
        throw new AuthServiceError('VALIDATION', 'Unable to process recovery request')
      }
    },
    async hasVerifiedMfaFactor(accessToken: string) {
      let response: Response
      try {
        response = await fetch(`${baseUrl}/auth/v1/user`, {
          method: 'GET',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${accessToken}`,
          },
          signal: AbortSignal.timeout(5000),
        })
      } catch {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Multi-factor authentication verification unavailable')
      }
      if (!response.ok) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Multi-factor authentication verification failed')
      }
      let user: { factors?: Array<{ status?: string }> }
      try {
        user = (await response.json()) as { factors?: Array<{ status?: string }> }
      } catch {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Invalid multi-factor authentication response')
      }
      if (!user || typeof user !== 'object') {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Invalid multi-factor authentication response')
      }
      if (user.factors !== undefined && !Array.isArray(user.factors)) {
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Invalid multi-factor authentication factors')
      }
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
  signIn(input: { email: string; password: string; portal?: 'citizen' | 'staff' | undefined }): Promise<{
    session: Session
    accessToken: string
    refreshToken: string
  }>
  signOut(accessToken: string): Promise<void>
  completeRecovery(input: { email: string; tokenHash: string; password: string }): Promise<void>
  requestPasswordRecovery(input: { email: string; redirectTo?: string }): Promise<{ accepted: true }>
}

export function createAuthService(options: SupabaseAuthServiceOptions): AuthService {
  const verifier = options.jwtVerifier ?? createJwtVerifier({ supabaseUrl: options.supabaseUrl })
  const recoveryAllowlist = new Set(
    [...(options.allowedRecoveryEmails ?? [])].map(e => e.trim().toLowerCase()),
  )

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
      // Server-side citizen provisioning ONLY with app default language ('en').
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
        if ((existing && !existing.active) || (await options.profiles.existsByUserId(claims.userId))) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Account is deactivated')
        }
        // Auto-provision citizen profile for verified Supabase users without a profile row.
        // Never grants officer or admin roles.
        const profile = existing ?? (await options.profiles.provisionCitizen(claims.userId, 'en'))
        if (!profile.active) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          throw new AuthServiceError('FORBIDDEN', 'Account is deactivated')
        }
        principal = { profile, expiresAt: claims.expiresAt }
      }

      // Portal gate restricts access — never grants or alters trusted backend roles.
      if (input.portal === 'staff' && principal.profile.role === 'citizen') {
        await gateway.signOutLocal(result.accessToken).catch(() => {})
        throw new AuthServiceError('FORBIDDEN', 'Staff or administrator access required')
      }

      // Preserve privileged MFA requirements: never accept an aal1 session when MFA is enrolled,
      // and fail closed if the upstream MFA factor check errors or times out.
      if (
        (principal.profile.role === 'officer' || principal.profile.role === 'admin') &&
        claims.aal !== 'aal2' &&
        gateway.hasVerifiedMfaFactor
      ) {
        let mfaEnrolled: boolean
        try {
          mfaEnrolled = await gateway.hasVerifiedMfaFactor(result.accessToken)
        } catch (error) {
          await gateway.signOutLocal(result.accessToken).catch(() => {})
          if (error instanceof AuthServiceError) throw error
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Multi-factor authentication verification unavailable')
        }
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
    async completeRecovery(input) {
      const email = input.email.trim().toLowerCase()
      if (!isApprovedRecoveryEmail(email, recoveryAllowlist)) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired recovery link')
      }
      await requireGateway().completeRecovery(email, input.tokenHash, input.password)
    },
    async requestPasswordRecovery(input) {
      const safeRedirect = sanitizeRedirectUrl(input.redirectTo, options.webOrigin)
      if (!safeRedirect) {
        throw new AuthServiceError('VALIDATION', 'Invalid redirect destination')
      }
      const normalizedEmail = input.email.trim().toLowerCase()
      // Only dispatch recovery email to explicitly approved synthetic test addresses.
      // Never contact placeholder directory emails or reveal account existence.
      if (!isApprovedRecoveryEmail(normalizedEmail, recoveryAllowlist)) {
        return { accepted: true }
      }
      await requireGateway().resetPasswordForEmail(normalizedEmail, safeRedirect)
      return { accepted: true }
    },
  }
}
