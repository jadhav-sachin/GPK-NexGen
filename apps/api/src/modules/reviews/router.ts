import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller, type GrievanceService } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, sendDomainError } from '../policy/index.js'

function requestIdOf(res: { locals: Record<string, unknown> }): string {
  return typeof res.locals.requestId === 'string' ? res.locals.requestId : '00000000-0000-4000-8000-000000000000'
}

export function createReviewsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: GrievanceService,
) {
  const router = Router()
  const staff = [requireAuth(auth), requireRole(['officer', 'admin'])] as const

  router.get(routes.reviews.path, ...staff, async (req, res) => {
    const query = routes.reviews.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid reviews query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await service.listReviews(caller, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.reviews.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.decide.path, ...staff, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.decide.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid review decision')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.decideReview(caller, params.data.id, {
        decision: body.data.decision,
        reason: body.data.reason,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.decide.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
