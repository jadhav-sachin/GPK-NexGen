import { Router, type Response } from 'express'
import { errorEnvelope, errorStatus, routes, type ErrorCode } from '@nivaran/contracts'
import { toSession } from './identity.js'
import { extractBearerToken, getPrincipal, requireAuth } from './middleware.js'
import { AuthServiceError, type AuthService } from './supabase-auth.js'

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

  router.get(routes.authSession.path, requireAuth(auth), (_req, res) => {
    const principal = getPrincipal(res)!
    res.json(routes.authSession.response.parse({ data: toSession(principal) }))
  })

  router.get(routes.authProfile.path, requireAuth(auth), async (req, res) => {
    const principal = getPrincipal(res)!
    const token = extractBearerToken(req.headers.authorization) ?? ''
    if (!auth.getProfileDetails) {
      return res.json(routes.authProfile.response.parse({
        data: {
          userId: principal.profile.userId,
          role: principal.profile.role,
          displayName: principal.profile.displayName ?? null,
          email: null,
          emailVerified: false,
          phone: null,
          locality: null,
          address: null,
          city: null,
          district: null,
          state: null,
          pinCode: null,
          profileComplete: principal.profile.role !== 'citizen' ? true : (principal.profile.profileComplete ?? false),
          preferredLanguage: principal.profile.preferredLanguage,
          createdAt: null,
        },
      }))
    }
    try {
      const details = await auth.getProfileDetails(principal, token)
      res.json(routes.authProfile.response.parse({ data: details }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.patch(routes.updateProfile.path, requireAuth(auth), async (req, res) => {
    const parsed = routes.updateProfile.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid profile update request')
    const principal = getPrincipal(res)!
    const token = extractBearerToken(req.headers.authorization) ?? ''
    if (!auth.updateOwnProfile) {
      return sendError(res, 'DEPENDENCY_UNAVAILABLE', 'Profile update is unavailable')
    }
    try {
      const updated = await auth.updateOwnProfile(principal, token, parsed.data)
      res.json(routes.updateProfile.response.parse({ data: updated }))
    } catch (error) {
      handleServiceError(res, error)
    }
  })

  router.post(routes.changePassword.path, requireAuth(auth), async (req, res) => {
    const parsed = routes.changePassword.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid password change request')
    const principal = getPrincipal(res)!
    const token = extractBearerToken(req.headers.authorization) ?? ''
    if (!auth.changePassword) {
      return sendError(res, 'DEPENDENCY_UNAVAILABLE', 'Password change is unavailable')
    }
    try {
      await auth.changePassword(principal, token, parsed.data)
      res.status(routes.changePassword.status).end()
    } catch (error) {
      handleServiceError(res, error)
    }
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
