import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { SlaService } from './service.js'

export function createSlaRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  sla: SlaService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.alerts.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.alerts.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid SLA alerts query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await sla.listAlerts(caller, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.alerts.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.acknowledge.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.acknowledge.input.safeParse(req.body)
    if (!params.success || !body.success) {
      return sendDomainError(res, 'VALIDATION', 'Invalid SLA alert acknowledgement request')
    }
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await sla.acknowledgeAlert(caller, params.data.id, {
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.acknowledge.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
