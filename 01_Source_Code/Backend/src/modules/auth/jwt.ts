type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { id as uuidSchema } from '@nivaran/contracts'

const ALLOWED_ALGS = new Set(['ES256', 'RS256'])
const DEFAULT_JWKS_TTL_MS = 5 * 60 * 1000
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

export type VerifiedJwtClaims = {
  readonly userId: string
  readonly issuer: string
  readonly expiresAt: string
  readonly expiresAtMs: number
  readonly keyId: string
  readonly aal?: string | null
}

export type JwkWithMeta = JsonWebKey & {
  kid?: string
  alg?: string
  use?: string
}

export type JwtVerifierOptions = {
  supabaseUrl: string
  fetchJwks?: () => Promise<JwkWithMeta[]>
  now?: () => number
  clockSkewSeconds?: number
  jwksTtlMs?: number
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8')
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function matchesAudience(aud: unknown, expected: string): boolean {
  if (typeof aud === 'string') return aud === expected
  if (Array.isArray(aud)) return aud.includes(expected)
  return false
}

export function createJwtVerifier(options: JwtVerifierOptions) {
  const issuer = `${options.supabaseUrl.replace(/\/$/, '')}/auth/v1`
  const jwksUrl = `${issuer}/.well-known/jwks.json`
  const now = options.now ?? (() => Date.now())
  const clockSkewSec = options.clockSkewSeconds ?? 0
  const jwksTtlMs = options.jwksTtlMs ?? DEFAULT_JWKS_TTL_MS

  let cachedKeys = new Map<string, { key: KeyObject; alg?: string }>()
  let cacheExpiresAt = 0
  let inFlight: Promise<void> | undefined

  const loadJwks = options.fetchJwks ?? (async (): Promise<JwkWithMeta[]> => {
    const response = await fetch(jwksUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error('JWKS fetch failed')
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || !Array.isArray((body as { keys?: unknown }).keys)) {
      throw new Error('Invalid JWKS payload')
    }
    return (body as { keys: JwkWithMeta[] }).keys
  })

  async function refreshKeys(force: boolean): Promise<void> {
    if (!force && cachedKeys.size > 0 && now() < cacheExpiresAt) return
    inFlight ??= (async () => {
      const keys = await loadJwks()
      const next = new Map<string, { key: KeyObject; alg?: string }>()
      for (const jwk of keys) {
        if (typeof jwk.kid !== 'string' || !jwk.kid) continue
        if (jwk.use && jwk.use !== 'sig') continue
        if (jwk.alg && !ALLOWED_ALGS.has(jwk.alg)) continue
        try {
          const key = createPublicKey({ key: jwk, format: 'jwk' } as unknown as Parameters<typeof createPublicKey>[0])
          next.set(jwk.kid, { key, ...(jwk.alg ? { alg: jwk.alg } : {}) })
        } catch {
          // Skip malformed key entry rather than disabling valid keys.
        }
      }
      if (next.size === 0) throw new Error('No usable signing keys in JWKS')
      cachedKeys = next
      cacheExpiresAt = now() + jwksTtlMs
    })().finally(() => {
      inFlight = undefined
    })
    await inFlight
  }

  return {
    issuer,
    async verify(token: string): Promise<VerifiedJwtClaims | null> {
      if (typeof token !== 'string' || !JWT_PATTERN.test(token)) return null
      const parts = token.split('.')
      if (parts.length !== 3) return null
      const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string]

      const header = decodeBase64UrlJson(encodedHeader)
      const payload = decodeBase64UrlJson(encodedPayload)
      if (!header || !payload) return null

      const alg = header.alg
      const kid = header.kid
      if (typeof alg !== 'string' || !ALLOWED_ALGS.has(alg)) return null
      if (typeof kid !== 'string' || !kid) return null

      // Validate claims strictly before signature check (except expiry uses current time).
      if (payload.iss !== issuer) return null
      if (!matchesAudience(payload.aud, 'authenticated')) return null

      const subResult = uuidSchema.safeParse(payload.sub)
      if (!subResult.success) return null

      const currentSec = Math.floor(now() / 1000)
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null
      if (payload.exp <= currentSec - clockSkewSec) return null
      if (payload.nbf !== undefined) {
        if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) return null
        if (payload.nbf > currentSec + clockSkewSec) return null
      }
      if (payload.iat !== undefined) {
        if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) return null
        if (payload.iat > currentSec + clockSkewSec) return null
      }

      try {
        await refreshKeys(false)
        let entry = cachedKeys.get(kid)
        if (!entry) {
          await refreshKeys(true)
          entry = cachedKeys.get(kid)
        }
        if (!entry) return null
        if (entry.alg && entry.alg !== alg) return null

        const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii')
        const signature = Buffer.from(encodedSignature, 'base64url')
        const valid = verify(
          'sha256',
          signingInput,
          alg === 'ES256'
            ? { key: entry.key, dsaEncoding: 'ieee-p1363' }
            : { key: entry.key },
          signature,
        )
        if (!valid) return null
      } catch {
        return null
      }

      const expiresAtMs = payload.exp * 1000
      const aal = typeof payload.aal === 'string' ? payload.aal : null
      // Never derive application role or departmentId from JWT claims (role, user_metadata, app_metadata).
      return {
        userId: subResult.data,
        issuer,
        expiresAt: new Date(expiresAtMs).toISOString(),
        expiresAtMs,
        keyId: kid,
        aal,
      }
    },
  }
}

export type JwtVerifier = ReturnType<typeof createJwtVerifier>
