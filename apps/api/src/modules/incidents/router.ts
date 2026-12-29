import { Router } from 'express'
import { memberParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { IncidentService } from './service.js'

export function createIncidentsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  incidents: IncidentService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.incidents.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.incidents.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid incidents query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await incidents.listIncidents(caller, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.incidents.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.member.path, authenticated, staffOnly, async (req, res) => {
    const params = memberParams.safeParse(req.params)
    const body = routes.member.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid incident decision request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await incidents.decideMembership(caller, params.data.id, params.data.grievanceId, {
        decision: body.data.decision,
        reason: body.data.reason,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.member.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
