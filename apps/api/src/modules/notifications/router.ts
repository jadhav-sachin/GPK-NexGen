import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, type AuthService } from '../auth/index.js'
import { makeHumanCaller, type GrievanceService } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, sendDomainError } from '../policy/index.js'

function requestIdOf(res: { locals: Record<string, unknown> }): string {
  return typeof res.locals.requestId === 'string' ? res.locals.requestId : '00000000-0000-4000-8000-000000000000'
}

export function createNotificationsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: GrievanceService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)

  router.get(routes.notifications.path, authenticated, async (req, res) => {
    const query = routes.notifications.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid notifications query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await service.listNotifications(caller, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.notifications.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.read.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.read.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid notification read request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.markNotificationRead(caller, params.data.id, {
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.read.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
