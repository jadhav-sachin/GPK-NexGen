import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { handleDomainError, parseQueryObject, sendDomainError } from '../policy/index.js'
import { makeHumanCaller, type GrievanceService } from './service.js'

function requestIdOf(res: { locals: Record<string, unknown> }): string {
  return typeof res.locals.requestId === 'string' ? res.locals.requestId : '00000000-0000-4000-8000-000000000000'
}

export function createGrievancesRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: GrievanceService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])
  const citizenOnly = requireRole(['citizen'])

  router.get(routes.grievances.path, authenticated, async (req, res) => {
    const parsed = routes.grievances.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await service.listGrievances(caller, {
        status: parsed.data.status,
        priority: parsed.data.priority,
        departmentId: parsed.data.departmentId,
        search: parsed.data.search,
        cursor: parsed.data.cursor,
        limit: parsed.data.limit,
      })
      res.json(routes.grievances.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.grievance.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const detail = await service.getGrievanceDetail(caller, params.data.id)
      res.json(routes.grievance.response.parse({ data: detail }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.timeline.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const query = routes.timeline.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!params.success || !query.success) return sendDomainError(res, 'VALIDATION', 'Invalid timeline request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await service.listTimeline(caller, params.data.id, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.timeline.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.feedback.path, authenticated, citizenOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.feedback.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid feedback request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.submitFeedback(caller, params.data.id, {
        resolutionVersion: body.data.resolutionVersion,
        decision: body.data.decision,
        comment: body.data.comment,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.feedback.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.assign.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.assign.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid assignment request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.assignGrievance(caller, params.data.id, {
        departmentId: body.data.departmentId,
        assignee: body.data.assignee,
        reason: body.data.reason,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.assign.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.order.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.order.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid work order request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const order = await service.createWorkOrder(caller, params.data.id, {
        action: body.data.action,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.order.response.parse({ data: order }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.resolve.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.resolve.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid resolution request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.resolveGrievance(caller, params.data.id, {
        evidence: body.data.evidence,
        resolution: body.data.resolution,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.resolve.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.close.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.close.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid closure request')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.closeGrievance(caller, params.data.id, {
        reason: body.data.reason,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.close.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.audit.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.audit.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid audit query')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await service.listAuditLogs(caller, {
        cursor: query.data.cursor,
        limit: query.data.limit,
      })
      res.json(routes.audit.response.parse({ data: result.items, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
