import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import {
  handleDomainError,
  parseQueryObject,
  requestIdOf,
  sendDomainError,
} from '../policy/index.js'
import type { HotspotService } from './service.js'

export function createHotspotsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: HotspotService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.hotspots.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.hotspots.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid hotspots query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const page = await service.listHotspots(caller, query.data)
      res.json(routes.hotspots.response.parse({
        data: page.items,
        meta: { nextCursor: page.nextCursor },
      }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.analyzeHotspots.path, authenticated, staffOnly, async (req, res) => {
    const body = routes.analyzeHotspots.input.safeParse(req.body ?? {})
    if (!body.success) return sendDomainError(res, 'VALIDATION', 'Invalid hotspot analysis payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const items = await service.analyzeHotspots(caller, body.data)
      res.json(routes.analyzeHotspots.response.parse({ data: items }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.reviewHotspotRecommendation.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.reviewHotspotRecommendation.input.safeParse(req.body)
    if (!params.success || !body.success) {
      return sendDomainError(res, 'VALIDATION', 'Invalid recommendation review payload')
    }
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.reviewRecommendation(caller, params.data.id, body.data)
      res.json(routes.reviewHotspotRecommendation.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
