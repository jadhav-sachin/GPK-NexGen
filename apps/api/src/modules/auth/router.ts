import { Router, type Response } from 'express'
import { errorEnvelope, errorStatus, routes, type ErrorCode } from '@nivaran/contracts'
import { toSession } from './identity.js'
import { extractBearerToken, getPrincipal, requireAuth } from './middleware.js'
import { AuthServiceError, type AuthService } from './supabase-auth.js'

function sendError(res: Response, code: ErrorCode, message: string, retryAfterSeconds?: number) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  const error = {
    code,
    message,
    requestId,
    ...(retryAfterSeconds !== undefined && retryAfterSeconds > 0 ? { details: { retryAfterSeconds } } : {}),
  }
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error }))
}

function handleServiceError(res: Response, error: unknown) {
  if (error instanceof AuthServiceError) {
    return sendError(res, error.code, error.message, error.retryAfterSeconds)
  }
  return sendError(res, 'INTERNAL', 'Authentication request failed')
}

export function createAuthRouter(auth: AuthService) {
  const router = Router()

  router.get(routes.authSession.path, requireAuth(auth), (_req, res) => {
    const principal = getPrincipal(res)!
    res.json(routes.authSession.response.parse({ data: toSession(principal) }))
  })

  // Strict schema rejects any client-supplied role, departmentId, or privilege flags.
  router.post(routes.signUp.path, async (req, res) => {
    const parsed = routes.signUp.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-up request')
    try {
      const result = await auth.signUpCitizen({
        email: parsed.data.email,
        password: parsed.data.password,
        preferredLanguage: parsed.data.preferredLanguage,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.status(result.confirmationRequired ? routes.signUp.confirmationStatus : routes.signUp.status).json(routes.signUp.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.signUpSendOtp.path, async (req, res) => {
    const parsed = routes.signUpSendOtp.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid email address')
    try {
      const result = await auth.sendSignUpOtp(parsed.data)
      res.json(routes.signUpSendOtp.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.signUpVerifyOtp.path, async (req, res) => {
    const parsed = routes.signUpVerifyOtp.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid verification code')
    try {
      const result = await auth.verifySignUpOtp(parsed.data)
      res.json(routes.signUpVerifyOtp.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.signUpComplete.path, async (req, res) => {
    const parsed = routes.signUpComplete.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid registration details')
    try {
      const result = await auth.completeSignUp(parsed.data)
      res.status(routes.signUpComplete.status).json(routes.signUpComplete.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.signIn.path, async (req, res) => {
    const parsed = routes.signIn.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-in request')
    try {
      const result = await auth.signIn({
        email: parsed.data.email,
        password: parsed.data.password,
        portal: parsed.data.portal,
      })
      res.json(routes.signIn.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.signOut.path, async (req, res) => {
    const token = extractBearerToken(req.headers.authorization)
    if (!token) return sendError(res, 'UNAUTHENTICATED', 'Authentication required')
    try {
      await auth.signOut(token)
      res.status(204).end()
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.recover.path, async (req, res) => {
    const parsed = routes.recover.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery request')
    try {
      const result = await auth.requestPasswordRecovery({
        email: parsed.data.email,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.json(routes.recover.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.recoverVerifyOtp.path, async (req, res) => {
    const parsed = routes.recoverVerifyOtp.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery code')
    try {
      const result = await auth.verifyRecoveryOtp(parsed.data)
      res.json(routes.recoverVerifyOtp.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.resetPassword.path, async (req, res) => {
    const parsed = routes.resetPassword.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery request')
    try {
      await auth.completeRecovery(parsed.data)
      res.status(routes.resetPassword.status).end()
    } catch (error) { handleServiceError(res, error) }
  })

  return router
}
