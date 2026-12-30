import { Router, type NextFunction, type Request, type Response } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { IntakeService } from './service.js'

function requireCompletedProfile(_req: Request, res: Response, next: NextFunction) {
  const principal = getPrincipal(res)
  if (principal?.profile.role === 'citizen' && principal.profile.profileComplete === false) {
    return sendDomainError(res, 'FORBIDDEN', 'Complete your citizen profile before submitting a new grievance')
  }
  next()
}

export function createIntakeRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: IntakeService,
) {
  const router = Router()
  const citizen = [requireAuth(auth), requireRole(['citizen'])] as const
  const citizenCompleted = [requireAuth(auth), requireRole(['citizen']), requireCompletedProfile] as const

  router.get(routes.listConversations.path, ...citizen, async (req, res) => {
    const query = routes.listConversations.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid conversations query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.listOpenConversations(caller, query.data.limit)
      res.status(routes.listConversations.status).json(routes.listConversations.response.parse({
        data,
        meta: { nextCursor: null },
      }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.conversations.path, ...citizenCompleted, async (req, res) => {
    const parsed = routes.conversations.input.safeParse(req.body)
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid conversation request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.startConversation(caller, parsed.data)
      res.status(routes.conversations.status).json(routes.conversations.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.conversation.path, ...citizen, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid conversation ID')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.getConversation(caller, params.data.id)
      res.status(routes.conversation.status).json(routes.conversation.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.messages.path, ...citizen, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.messages.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid message request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.postMessage(caller, params.data.id, body.data)
      res.status(routes.messages.status).json(routes.messages.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.patch(routes.editDraft.path, ...citizen, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.editDraft.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid draft edit request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.editDraft(caller, params.data.id, body.data)
      res.status(routes.editDraft.status).json(routes.editDraft.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.confirm.path, ...citizenCompleted, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.confirm.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid confirmation request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const data = await service.confirmDraft(caller, params.data.id, body.data)
      res.status(routes.confirm.status).json(routes.confirm.response.parse({ data }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
