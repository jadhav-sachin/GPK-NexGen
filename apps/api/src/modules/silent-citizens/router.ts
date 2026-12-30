import { Router } from 'express'
import { routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { SilentCitizenService } from './service.js'

export function createSilentCitizensRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: SilentCitizenService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.silentReminders.path, authenticated, async (req, res) => {
    const query = routes.silentReminders.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid reminders query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.listReminders(caller, query.data.limit)
      res.json(routes.silentReminders.response.parse({ data, meta: { nextCursor: null } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.scanSilentCitizens.path, authenticated, staffOnly, async (req, res) => {
    const body = routes.scanSilentCitizens.input.safeParse(req.body ?? {})
    if (!body.success) return sendDomainError(res, 'VALIDATION', 'Invalid silent-citizen scan payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.scanSilentCitizens(caller, body.data)
      res.json(routes.scanSilentCitizens.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
