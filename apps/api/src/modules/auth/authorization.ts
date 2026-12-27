import type { TrustedPrincipal } from './identity.js'

export type GrievanceAccessTarget = {
  readonly citizenId: string
  readonly departmentId: string | null
  readonly identityHiding: boolean
}

export type GrievanceIdentityRecord = {
  readonly contactName?: string | null
  readonly contactChannel?: string | null
  readonly exactLocation?: string | null
}

const PLACEHOLDER_EMAIL_PATTERNS = [
  /\.example$/i,
  /\.invalid$/i,
  /\.test$/i,
  /@demo\./i,
  /@placeholder\./i,
  /@synthetic\./i,
]

export function canAccessUnassignedQueue(principal: TrustedPrincipal): boolean {
  if (!principal.profile.active) return false
  return principal.profile.role === 'admin' || principal.profile.canReviewUnassigned
}

export function canAccessGrievance(principal: TrustedPrincipal, target: GrievanceAccessTarget): boolean {
  if (!principal.profile.active) return false
  const { userId, role, departmentId } = principal.profile

  if (role === 'citizen') {
    return target.citizenId === userId
  }
  if (role === 'admin') {
    return true
  }
  // Officer: unassigned/unknown cases go strictly to authorized central review.
  if (target.departmentId === null) {
    return principal.profile.canReviewUnassigned
  }
  return departmentId === target.departmentId
}

export function canAccessIdentity(principal: TrustedPrincipal, target: GrievanceAccessTarget): boolean {
  if (!principal.profile.active) return false
  const { userId, role } = principal.profile

  // Citizen may always view their own identity fields.
  if (role === 'citizen') {
    return target.citizenId === userId
  }
  // Identity-hiding cases deny department access alone; require explicit protected-identity authorization.
  if (target.identityHiding) {
    return principal.profile.canAccessProtectedIdentity
  }
  return canAccessGrievance(principal, target)
}

export function redactGrievanceForCaller<T extends GrievanceAccessTarget & { identity?: GrievanceIdentityRecord }>(
  principal: TrustedPrincipal,
  record: T,
): Omit<T, 'identity' | 'citizenId'> & { citizenId?: string; identity?: GrievanceIdentityRecord } {
  const { citizenId, identity, ...operational } = record
  if (canAccessIdentity(principal, record)) {
    return {
      ...operational,
      citizenId,
      ...(identity !== undefined ? { identity } : {}),
    }
  }
  return operational
}

const PUBLIC_FORBIDDEN_KEYS = new Set([
  'citizenId',
  'citizen_id',
  'userId',
  'user_id',
  'contactName',
  'contact_name',
  'contactChannel',
  'contact_channel',
  'contactEmail',
  'contact_email_demo',
  'email',
  'phone',
  'exactLocation',
  'exact_location',
  'complaintText',
  'complaint_text',
  'rawText',
  'raw_text',
  'transcript',
  'prompt',
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'authorization',
  'secret',
  'apiKey',
  'identity',
])

export function redactPublicRecord<T extends Record<string, unknown>>(record: T): Record<string, unknown> {
  const safe: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (PUBLIC_FORBIDDEN_KEYS.has(key)) continue
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      safe[key] = redactPublicRecord(value as Record<string, unknown>)
    } else {
      safe[key] = value
    }
  }
  return safe
}

export function sanitizeRedirectUrl(candidate: string | undefined, allowedOrigin: string): string | null {
  if (candidate === undefined) return allowedOrigin
  if (!candidate || /[\r\n\t]/.test(candidate)) return null
  if (candidate.startsWith('//')) return null

  try {
    const allowed = new URL(allowedOrigin)
    if (candidate.startsWith('/')) {
      const resolved = new URL(candidate, allowed.origin)
      if (resolved.origin !== allowed.origin) return null
      if (!['http:', 'https:'].includes(resolved.protocol)) return null
      return resolved.href
    }
    const parsed = new URL(candidate)
    if (parsed.origin !== allowed.origin) return null
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
    return parsed.href
  } catch {
    return null
  }
}

export function isApprovedRecoveryEmail(email: string, allowlist: ReadonlySet<string>): boolean {
  const normalized = email.trim().toLowerCase()
  if (!normalized || !normalized.includes('@')) return false
  // Explicit server allowlist controls recovery dispatch; empty list fails closed.
  if (allowlist.has(normalized)) return true
  if (PLACEHOLDER_EMAIL_PATTERNS.some(pattern => pattern.test(normalized))) return false
  return false
}
