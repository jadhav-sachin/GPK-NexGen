import type { RequestHandler, Response } from 'express'
import { errorEnvelope, errorStatus, type ErrorCode, type Role } from '@nivaran/contracts'
import { canAccessUnassignedQueue } from './authorization.js'
import type { TrustedPrincipal } from './identity.js'
import type { AuthService } from './supabase-auth.js'

function sendAuthError(res: Response, code: ErrorCode, message: string) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error: { code, message, requestId } }))
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match?.[1] ?? null
}

export function getPrincipal(res: Response): TrustedPrincipal | null {
  const candidate = res.locals.principal as TrustedPrincipal | undefined
  return candidate ?? null
}

export function requireAuth(auth: Pick<AuthService, 'authenticatePrincipal'>): RequestHandler {
  return async (req, res, next) => {
    const token = extractBearerToken(req.headers.authorization)
    if (!token) {
      return sendAuthError(res, 'UNAUTHENTICATED', 'Authentication required')
    }
    try {
      const principal = await auth.authenticatePrincipal(token)
      if (!principal) {
        return sendAuthError(res, 'UNAUTHENTICATED', 'Invalid or expired session')
      }
      res.locals.principal = principal
      next()
    } catch {
      return sendAuthError(res, 'DEPENDENCY_UNAVAILABLE', 'Authentication check unavailable')
    }
  }
}

export function requireRole(allowed: readonly Role[]): RequestHandler {
  const allowedSet = new Set(allowed)
  return (_req, res, next) => {
    const principal = getPrincipal(res)
    if (!principal) {
      return sendAuthError(res, 'UNAUTHENTICATED', 'Authentication required')
    }
    if (!allowedSet.has(principal.profile.role)) {
      return sendAuthError(res, 'FORBIDDEN', 'Insufficient permissions')
    }
    next()
  }
}

export function requireUnassignedReview(): RequestHandler {
  return (_req, res, next) => {
    const principal = getPrincipal(res)
    if (!principal) {
      return sendAuthError(res, 'UNAUTHENTICATED', 'Authentication required')
    }
    if (!canAccessUnassignedQueue(principal)) {
      return sendAuthError(res, 'FORBIDDEN', 'Central review authorization required')
    }
    next()
  }
}
