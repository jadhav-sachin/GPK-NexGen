import { Router } from 'express'
import { routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { AnalyticsService } from './service.js'

export function createAnalyticsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: AnalyticsService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.analytics.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.analytics.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid analytics window query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.getOverview(caller, query.data)
      res.json(routes.analytics.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
