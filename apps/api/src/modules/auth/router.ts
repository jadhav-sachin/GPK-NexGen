import { Router, type Response } from 'express'
import { z } from 'zod'
import { errorEnvelope, errorStatus, language, type ErrorCode } from '@nivaran/contracts'
import { toSession } from './identity.js'
import { extractBearerToken, getPrincipal, requireAuth } from './middleware.js'
import { AuthServiceError, type AuthService } from './supabase-auth.js'

const signUpBody = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  preferredLanguage: language.default('en'),
  redirectTo: z.string().min(1).max(512).optional(),
})

const signInBody = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
})

const recoverBody = z.strictObject({
  email: z.email().max(254),
  redirectTo: z.string().min(1).max(512).optional(),
})

function sendError(res: Response, code: ErrorCode, message: string) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error: { code, message, requestId } }))
}

function handleServiceError(res: Response, error: unknown) {
  if (error instanceof AuthServiceError) {
    return sendError(res, error.code, error.message)
  }
  return sendError(res, 'INTERNAL', 'Authentication request failed')
}

export function createAuthRouter(auth: AuthService) {
  const router = Router()

  router.get('/session', requireAuth(auth), (_req, res) => {
    const principal = getPrincipal(res)!
    res.json({ data: toSession(principal) })
  })

  // Strict schema rejects any client-supplied role, departmentId, or privilege flags.
  router.post('/sign-up', async (req, res) => {
    const parsed = signUpBody.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-up request')
    try {
      const result = await auth.signUpCitizen({
        email: parsed.data.email,
        password: parsed.data.password,
        preferredLanguage: parsed.data.preferredLanguage,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.status(result.confirmationRequired ? 202 : 201).json({ data: result })
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post('/sign-in', async (req, res) => {
    const parsed = signInBody.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-in request')
    try {
      const result = await auth.signIn(parsed.data)
      res.json({ data: result })
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post('/sign-out', async (req, res) => {
    const token = extractBearerToken(req.headers.authorization)
    if (!token) return sendError(res, 'UNAUTHENTICATED', 'Authentication required')
    try {
      await auth.signOut(token)
      res.status(204).end()
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post('/recover', async (req, res) => {
    const parsed = recoverBody.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery request')
    try {
      const result = await auth.requestPasswordRecovery({
        email: parsed.data.email,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.json({ data: result })
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  return router
}
