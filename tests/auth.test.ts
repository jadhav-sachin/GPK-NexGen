import { generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { errorEnvelope, session as sessionSchema } from '@nivaran/contracts'
import { createApp } from '../apps/api/src/app.js'
import {
  AI_SYSTEM_ACTOR,
  AuthAuthorizationError,
  canAccessGrievance,
  canAccessIdentity,
  canAccessUnassignedQueue,
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  isApprovedRecoveryEmail,
  isSystemActor,
  redactGrievanceForCaller,
  redactPublicRecord,
  sanitizeRedirectUrl,
  toHumanActor,
  type JwkWithMeta,
  type SupabaseAuthGateway,
  type TrustedPrincipal,
  type TrustedProfile,
} from '../apps/api/src/modules/auth/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const WEB_ORIGIN = 'http://localhost:5173'
const KID = 'test-es256-key-1'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_A_ID = '33333333-3333-4333-8333-333333333333'
const CENTRAL_OFFICER_ID = '44444444-4444-4444-8444-444444444444'
const ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const PROTECTED_REVIEWER_ID = '66666666-6666-4666-8666-666666666666'
const UNPROVISIONED_ID = '77777777-7777-4777-8777-777777777777'
const INACTIVE_ID = '88888888-8888-4888-8888-888888888888'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk: JwkWithMeta = {
  ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
  kid: KID,
  alg: 'ES256',
  use: 'sig',
}

function makeJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'ES256', kid: KID, typ: 'JWT' },
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url')
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url')
  if (header.alg === 'none') return `${h}.${p}.unsigned`
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `${h}.${p}.${sig}`
}

const citizenA: TrustedProfile = {
  userId: CITIZEN_A_ID,
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}
const officerA: TrustedProfile = {
  userId: OFFICER_A_ID,
  role: 'officer',
  departmentId: 'DEPT-01',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}
const centralOfficer: TrustedProfile = {
  userId: CENTRAL_OFFICER_ID,
  role: 'officer',
  departmentId: 'DEPT-02',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'hi',
}
const adminPlain: TrustedProfile = {
  userId: ADMIN_ID,
  role: 'admin',
  departmentId: null,
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'mr',
}
const protectedReviewer: TrustedProfile = {
  userId: PROTECTED_REVIEWER_ID,
  role: 'admin',
  departmentId: null,
  canReviewUnassigned: true,
  canAccessProtectedIdentity: true,
  active: true,
  preferredLanguage: 'en',
}
const inactiveUser: TrustedProfile = {
  userId: INACTIVE_ID,
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: false,
  preferredLanguage: 'en',
}

const asPrincipal = (profile: TrustedProfile): TrustedPrincipal => ({
  profile,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
})

describe('T04 JWT verification and trusted profile roles', () => {
  const fixedNow = Date.parse('2026-12-27T10:00:00.000Z')
  const nowSec = Math.floor(fixedNow / 1000)
  const verifier = createJwtVerifier({
    supabaseUrl: SUPABASE_URL,
    fetchJwks: async () => [publicJwk],
    now: () => fixedNow,
  })

  it('accepts a valid ES256 token and ignores forged role/metadata claims', async () => {
    const token = makeJwt({
      iss: ISSUER,
      aud: 'authenticated',
      sub: CITIZEN_A_ID,
      iat: nowSec - 10,
      exp: nowSec + 300,
      role: 'admin',
      user_metadata: { role: 'admin', departmentId: 'DEPT-01' },
      app_metadata: { role: 'admin' },
    })
    const claims = await verifier.verify(token)
    expect(claims).not.toBeNull()
    expect(claims?.userId).toBe(CITIZEN_A_ID)
    expect(claims?.keyId).toBe(KID)
    expect('role' in (claims as object)).toBe(false)

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([citizenA]),
      jwtVerifier: verifier,
    })
    const session = await auth.authenticate(token)
    expect(session?.profile).toEqual({ userId: CITIZEN_A_ID, role: 'citizen', departmentId: null })
  })

  it('rejects expired, wrong-issuer, wrong-audience, forged, alg=none, and HS256 tokens', async () => {
    const base = { iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, iat: nowSec - 600, exp: nowSec + 300 }
    const expired = makeJwt({ ...base, exp: nowSec - 1 })
    const wrongIss = makeJwt({ ...base, iss: 'https://evil.example/auth/v1' })
    const wrongAud = makeJwt({ ...base, aud: 'anon' })
    const algNone = makeJwt(base, { alg: 'none', kid: KID })
    const hs256 = makeJwt(base, { alg: 'HS256', kid: KID })
    const tampered = makeJwt(base).slice(0, -4) + 'AAAA'

    for (const bad of [expired, wrongIss, wrongAud, algNone, hs256, tampered, 'not-a-jwt']) {
      expect(await verifier.verify(bad)).toBeNull()
    }
  })

  it('fails closed for unprovisioned or inactive profiles', async () => {
    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([inactiveUser]),
      jwtVerifier: verifier,
    })
    const unprovToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: UNPROVISIONED_ID, exp: nowSec + 300 })
    const inactiveToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: INACTIVE_ID, exp: nowSec + 300 })
    expect(await auth.authenticate(unprovToken)).toBeNull()
    expect(await auth.authenticate(inactiveToken)).toBeNull()
  })
})

describe('T04 ownership, department, unassigned review, identity-hiding and redaction', () => {
  const dept1Normal = {
    citizenId: CITIZEN_A_ID,
    departmentId: 'DEPT-01',
    identityHiding: false,
    contactName: 'Synthetic Citizen A',
    identity: { contactName: 'Synthetic Citizen A', contactChannel: 'demo', exactLocation: 'Lane 4' },
  }
  const dept1Hidden = {
    citizenId: CITIZEN_A_ID,
    departmentId: 'DEPT-01',
    identityHiding: true,
    identity: { contactName: 'Hidden Reporter', contactChannel: 'demo', exactLocation: 'Private Bldg' },
  }
  const unassignedCase = {
    citizenId: CITIZEN_B_ID,
    departmentId: null,
    identityHiding: false,
  }

  it('enforces citizen cross-account denial', () => {
    const pA = asPrincipal(citizenA)
    expect(canAccessGrievance(pA, dept1Normal)).toBe(true)
    expect(canAccessIdentity(pA, dept1Hidden)).toBe(true)
    expect(canAccessGrievance(pA, unassignedCase)).toBe(false)
    expect(canAccessIdentity(pA, unassignedCase)).toBe(false)
  })

  it('enforces officer cross-department denial and central unassigned review', () => {
    const pOfficer = asPrincipal(officerA)
    const pCentral = asPrincipal(centralOfficer)
    const pAdmin = asPrincipal(adminPlain)

    expect(canAccessGrievance(pOfficer, dept1Normal)).toBe(true)
    expect(canAccessGrievance(pOfficer, { ...dept1Normal, departmentId: 'DEPT-02' })).toBe(false)
    expect(canAccessGrievance(pOfficer, unassignedCase)).toBe(false)
    expect(canAccessUnassignedQueue(pOfficer)).toBe(false)

    expect(canAccessGrievance(pCentral, unassignedCase)).toBe(true)
    expect(canAccessUnassignedQueue(pCentral)).toBe(true)

    expect(canAccessGrievance(pAdmin, dept1Normal)).toBe(true)
    expect(canAccessGrievance(pAdmin, unassignedCase)).toBe(true)
    expect(canAccessUnassignedQueue(pAdmin)).toBe(true)
    expect(canAccessUnassignedQueue(asPrincipal(citizenA))).toBe(false)
  })

  it('denies protected identity for identity-hiding cases unless explicitly authorized', () => {
    const pOfficer = asPrincipal(officerA)
    const pAdmin = asPrincipal(adminPlain)
    const pReviewer = asPrincipal(protectedReviewer)

    expect(canAccessIdentity(pOfficer, dept1Normal)).toBe(true)
    expect(canAccessIdentity(pOfficer, dept1Hidden)).toBe(false)
    expect(canAccessIdentity(pAdmin, dept1Hidden)).toBe(false)
    expect(canAccessIdentity(pReviewer, dept1Hidden)).toBe(true)

    expect(canAccessIdentity(asPrincipal({ ...officerA, canAccessProtectedIdentity: true }), {
      ...dept1Hidden, departmentId: 'other-department',
    })).toBe(false)
    const redactedForOfficer = redactGrievanceForCaller(pOfficer, dept1Hidden)
    expect(redactedForOfficer.citizenId).toBeUndefined()
    expect(redactedForOfficer.identity).toBeUndefined()

    const visibleForReviewer = redactGrievanceForCaller(pReviewer, dept1Hidden)
    expect(visibleForReviewer.citizenId).toBe(CITIZEN_A_ID)
    expect(visibleForReviewer.identity).toEqual(dept1Hidden.identity)
  })

  it('strips sensitive fields from public records and isolates AI_SYSTEM actor', () => {
    const redacted = redactPublicRecord({
      reference: 'GRV-001',
      status: 'HUMAN_REVIEW',
      unknown: 'private', children: [{ email: 'synthetic' }],
      citizenId: CITIZEN_A_ID,
      complaintText: 'private narrative',
      exactLocation: 'Flat 12',
      email: 'citizen@example.invalid',
      accessToken: 'secret',
      nested: { contactName: 'Hidden', categoryId: 'CAT-01' },
    })
    expect(redacted).toEqual({
      status: 'HUMAN_REVIEW',
    })
    expect(isSystemActor(AI_SYSTEM_ACTOR)).toBe(true)
    expect(AI_SYSTEM_ACTOR.isHuman).toBe(false)
    const human = toHumanActor(asPrincipal(officerA))
    expect(isSystemActor(human)).toBe(false)
    expect(human.isHuman).toBe(true)
  })

  it('prevents non-admins from provisioning staff and blocks AI_SYSTEM role', async () => {
    const repo = createInMemoryProfileRepository([citizenA, officerA, adminPlain])
    await expect(
      repo.provisionStaff(asPrincipal(citizenA), { userId: CITIZEN_B_ID, role: 'admin', departmentId: null }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    await expect(
      repo.provisionStaff(asPrincipal(officerA), { userId: CITIZEN_B_ID, role: 'officer', departmentId: 'DEPT-01' }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    await expect(
      repo.provisionStaff(asPrincipal(adminPlain), {
        userId: CITIZEN_B_ID,
        role: 'AI_SYSTEM' as unknown as 'officer',
        departmentId: null,
      }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    const created = await repo.provisionStaff(asPrincipal(adminPlain), {
      userId: CITIZEN_B_ID,
      role: 'officer',
      departmentId: 'DEPT-01',
    })
    expect(created.role).toBe('officer')
    expect(created.departmentId).toBe('DEPT-01')
  })
})

describe('T04 safe redirects, recovery allowlist and auth HTTP routes', () => {
  it('validates same-origin redirects and approved recovery emails only', () => {
    expect(sanitizeRedirectUrl('/reset-password', WEB_ORIGIN)).toBe(`${WEB_ORIGIN}/reset-password`)
    expect(sanitizeRedirectUrl(`${WEB_ORIGIN}/reset-password`, WEB_ORIGIN)).toBe(`${WEB_ORIGIN}/reset-password`)
    expect(sanitizeRedirectUrl('https://evil.example/phish', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('//evil.example/phish', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('javascript:alert(1)', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('/ok\r\nSet-Cookie: bad', WEB_ORIGIN)).toBeNull()

    const allowlist = new Set(['qa-approved@example.org'])
    expect(isApprovedRecoveryEmail('qa-approved@example.org', allowlist)).toBe(true)
    expect(isApprovedRecoveryEmail('other@example.org', allowlist)).toBe(false)
    expect(isApprovedRecoveryEmail('dept@agency.demo', allowlist)).toBe(false)
  })

  it('enforces auth router validation, sign-up role-elevation denial, session and sign-out', async () => {
    const fixedNow = Date.parse('2026-12-27T10:00:00.000Z')
    const nowSec = Math.floor(fixedNow / 1000)
    const validToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec + 300 })
    const expiredToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec - 10 })

    const gateway: SupabaseAuthGateway = {
      signUp: vi.fn(async () => ({
        userId: CITIZEN_B_ID,
        accessToken: null,
        refreshToken: null,
        confirmationRequired: true,
      })),
      signInWithPassword: vi.fn(async () => ({
        userId: CITIZEN_A_ID,
        accessToken: validToken,
        refreshToken: 'refresh-token',
      })),
      signOutLocal: vi.fn(async () => {}),
      completeRecovery: vi.fn(async () => {}),
      resetPasswordForEmail: vi.fn(async () => {}),
    }

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([citizenA]),
      gateway,
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
        now: () => fixedNow,
      }),
      allowedRecoveryEmails: new Set(['approved-citizen@example.org']),
    })

    const app = createApp({ auth })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1/auth`

      // Missing & expired tokens -> 401
      const noToken = await fetch(`${base}/session`)
      expect(noToken.status).toBe(401)
      expect(errorEnvelope.safeParse(await noToken.json()).success).toBe(true)

      const expired = await fetch(`${base}/session`, {
        headers: { authorization: `Bearer ${expiredToken}` },
      })
      expect(expired.status).toBe(401)

      // Valid token -> 200 with contract session
      const ok = await fetch(`${base}/session`, {
        headers: { authorization: `Bearer ${validToken}` },
      })
      expect(ok.status).toBe(200)
      const body = (await ok.json()) as { data: unknown }
      expect(sessionSchema.parse(body.data).profile.role).toBe('citizen')

      // Role self-elevation attempt on sign-up -> 400 strict validation rejection
      const elevate = await fetch(`${base}/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'new-citizen@example.org',
          password: 'SafePassword123!',
          role: 'admin',
        }),
      })
      expect(elevate.status).toBe(400)
      expect(gateway.signUp).not.toHaveBeenCalled()

      // Recovery: unapproved email returns generic 200 without invoking provider
      const unapprovedRecover = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'dept@placeholder.demo', redirectTo: '/reset-password' }),
      })
      expect(unapprovedRecover.status).toBe(200)
      expect(gateway.resetPasswordForEmail).not.toHaveBeenCalled()

      // Recovery: bad redirect rejected
      const badRedirect = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved-citizen@example.org', redirectTo: 'https://evil.example' }),
      })
      expect(badRedirect.status).toBe(400)

      // Recovery: approved email calls provider with safe redirect
      const approvedRecover = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved-citizen@example.org', redirectTo: '/reset-password' }),
      })
      expect(approvedRecover.status).toBe(200)
      expect(gateway.resetPasswordForEmail).toHaveBeenCalledWith(
        'approved-citizen@example.org',
        `${WEB_ORIGIN}/reset-password`,
      )

      // Sign-in & sign-out
      const signedIn = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'citizen@example.org', password: 'SafePassword123!' }),
      })
      expect(signedIn.status).toBe(200)

      const signedOut = await fetch(`${base}/sign-out`, {
        method: 'POST',
        headers: { authorization: `Bearer ${validToken}` },
      })
      expect(signedOut.status).toBe(204)
      expect(gateway.signOutLocal).toHaveBeenCalledWith(validToken)
    } finally {
      server.close()
    }
  })

  it('enforces Email OTP registration, purpose separation, existing-account safety, cooldown, attempts, recovery, staff portal gate, and MFA', async () => {
    let clock = Date.parse('2026-12-30T01:00:00.000Z')
    const nowSec = () => Math.floor(clock / 1000)

    const NEW_CITIZEN_ID = '99999999-9999-4999-8999-999999999999'
    const newToken = () => makeJwt({ iss: ISSUER, aud: 'authenticated', sub: NEW_CITIZEN_ID, exp: nowSec() + 600, aal: 'aal1' })
    const existingCitizenToken = () => makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec() + 600, aal: 'aal1' })
    const officerTokenAal1 = () => makeJwt({ iss: ISSUER, aud: 'authenticated', sub: OFFICER_A_ID, exp: nowSec() + 600, aal: 'aal1' })

    let passwordVersion = 1
    const issuedTokens = new Set<string>()
    const mfaUsers = new Set<string>()

    const gateway: SupabaseAuthGateway = {
      signUp: vi.fn(async () => ({ userId: null, accessToken: null, refreshToken: null, confirmationRequired: true })),
      sendSignUpOtp: vi.fn(async () => {}),
      verifySignUpOtp: vi.fn(async (email: string, otp: string) => {
        if (otp !== '123456') {
          const { AuthServiceError } = await import('../apps/api/src/modules/auth/supabase-auth.js')
          throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
        }
        const userId = email === 'existing@example.org' ? CITIZEN_A_ID : NEW_CITIZEN_ID
        const tok = email === 'existing@example.org' ? existingCitizenToken() : newToken()
        issuedTokens.add(tok)
        return { userId, accessToken: tok, refreshToken: 'refresh-otp' }
      }),
      updatePassword: vi.fn(async () => {
        passwordVersion += 1
      }),
      resetPasswordForEmail: vi.fn(async () => {}),
      verifyRecoveryOtp: vi.fn(async (_email: string, otp: string) => {
        if (otp !== '654321') {
          const { AuthServiceError } = await import('../apps/api/src/modules/auth/supabase-auth.js')
          throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired verification code')
        }
        return { userId: CITIZEN_A_ID, accessToken: existingCitizenToken(), refreshToken: 'refresh-rec' }
      }),
      signInWithPassword: vi.fn(async ({ email, password }) => {
        const { AuthServiceError } = await import('../apps/api/src/modules/auth/supabase-auth.js')
        if (email === 'officer@example.org' && password === 'StaffPass123!') {
          return { userId: OFFICER_A_ID, accessToken: officerTokenAal1(), refreshToken: 'refresh-staff' }
        }
        if (email === 'approved@example.org' && password === (passwordVersion > 1 ? 'NewSafePass123!' : 'OldPass123!')) {
          return { userId: CITIZEN_A_ID, accessToken: existingCitizenToken(), refreshToken: 'refresh-cit' }
        }
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid email or password')
      }),
      signOutLocal: vi.fn(async () => {}),
      completeRecovery: vi.fn(async () => {}),
      hasVerifiedMfaFactor: vi.fn(async (token: string) => {
        const sub = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')).sub as string
        return mfaUsers.has(sub)
      }),
    }

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([citizenA, officerA, inactiveUser]),
      gateway,
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
        now: () => clock,
      }),
      allowedRecoveryEmails: new Set(['approved@example.org']),
      now: () => clock,
    })

    const app = createApp({ auth })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1/auth`

      // 1) Registration OTP send + resend cooldown
      const send1 = await fetch(`${base}/sign-up/send-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org' }),
      })
      expect(send1.status).toBe(200)
      const cooldown = await fetch(`${base}/sign-up/send-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org' }),
      })
      expect(cooldown.status).toBe(429)

      // 2) Wrong OTP rejected and attempt limit enforced (5 failures -> 429)
      for (let i = 0; i < 5; i++) {
        const bad = await fetch(`${base}/sign-up/verify-otp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'new@example.org', otp: '000000' }),
        })
        expect(bad.status).toBe(401)
      }
      const locked = await fetch(`${base}/sign-up/verify-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', otp: '123456' }),
      })
      expect(locked.status).toBe(429)

      // 3) After cooldown, resend resets attempts and succeeds
      clock += 61_000
      const send2 = await fetch(`${base}/sign-up/send-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org' }),
      })
      expect(send2.status).toBe(200)

      // 4) Expiry enforced (300s)
      clock += 301_000
      const expiredOtp = await fetch(`${base}/sign-up/verify-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', otp: '123456' }),
      })
      expect(expiredOtp.status).toBe(401)

      // 5) Fresh send + verify + complete provisions citizen role ONLY
      const send3 = await fetch(`${base}/sign-up/send-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org' }),
      })
      expect(send3.status).toBe(200)
      const verified = await fetch(`${base}/sign-up/verify-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', otp: '123456' }),
      })
      expect(verified.status).toBe(200)
      const { data: { verificationToken: signupToken } } = (await verified.json()) as { data: { verificationToken: string } }

      // Strict schema blocks role injection on complete
      const injectedRole = await fetch(`${base}/sign-up/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', verificationToken: signupToken, password: 'SafePassword123!', role: 'admin' }),
      })
      expect(injectedRole.status).toBe(400)

      // Signup verification token CANNOT be used for password recovery (purpose separation!)
      const crossUse = await fetch(`${base}/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', verificationToken: signupToken, password: 'SafePassword123!' }),
      })
      expect(crossUse.status).toBe(401)

      const completed = await fetch(`${base}/sign-up/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', verificationToken: signupToken, password: 'SafePassword123!' }),
      })
      expect(completed.status).toBe(201)
      const completeBody = (await completed.json()) as { data: { session: { profile: { role: string } } } }
      expect(completeBody.data.session.profile.role).toBe('citizen')

      // Reused verificationToken rejected
      const reused = await fetch(`${base}/sign-up/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.org', verificationToken: signupToken, password: 'SafePassword123!' }),
      })
      expect(reused.status).toBe(401)

      // 6) Existing account trying registration OTP gets 409 CONFLICT and temp session signed out
      await fetch(`${base}/sign-up/send-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'existing@example.org' }),
      })
      const existingVerify = await fetch(`${base}/sign-up/verify-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'existing@example.org', otp: '123456' }),
      })
      expect(existingVerify.status).toBe(409)
      expect(gateway.signOutLocal).toHaveBeenCalled()

      // 7) Complete OTP password recovery flow: old password fails, new password works, token invalidated
      const recSend = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org' }),
      })
      expect(recSend.status).toBe(200)
      const recVerify = await fetch(`${base}/recover/verify-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', otp: '654321' }),
      })
      expect(recVerify.status).toBe(200)
      const { data: { verificationToken: recToken } } = (await recVerify.json()) as { data: { verificationToken: string } }

      // Recovery token CANNOT complete signup
      const recCrossUse = await fetch(`${base}/sign-up/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', verificationToken: recToken, password: 'NewSafePass123!' }),
      })
      expect(recCrossUse.status).toBe(401)

      const resetOk = await fetch(`${base}/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', verificationToken: recToken, password: 'NewSafePass123!' }),
      })
      expect(resetOk.status).toBe(204)

      // Reused recovery token fails
      const resetReused = await fetch(`${base}/reset-password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', verificationToken: recToken, password: 'AnotherPass123!' }),
      })
      expect(resetReused.status).toBe(401)

      // Old password fails, new password works
      const oldPwdLogin = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', password: 'OldPass123!' }),
      })
      expect(oldPwdLogin.status).toBe(401)
      const newPwdLogin = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', password: 'NewSafePass123!' }),
      })
      expect(newPwdLogin.status).toBe(200)

      // 8) Staff portal gate rejects citizen with 403 and allows officer
      const citizenOnStaff = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved@example.org', password: 'NewSafePass123!', portal: 'staff' }),
      })
      expect(citizenOnStaff.status).toBe(403)

      const officerOnStaff = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'officer@example.org', password: 'StaffPass123!', portal: 'staff' }),
      })
      expect(officerOnStaff.status).toBe(200)

      // 9) Privileged account with verified MFA factor cannot bypass with aal1 session
      mfaUsers.add(OFFICER_A_ID)
      const officerMfaBlocked = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'officer@example.org', password: 'StaffPass123!', portal: 'staff' }),
      })
      expect(officerMfaBlocked.status).toBe(403)
    } finally {
      server.close()
    }
  })
})
