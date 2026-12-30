import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { canAccessGrievance, getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { DomainError, handleDomainError, requestIdOf, sendDomainError, type PolicyRepository } from '../policy/index.js'
import type { SlaService } from '../sla/index.js'
import type { SimulatedClock } from './clock.js'
import type { EscalationsService } from './escalations-service.js'
import type { TasksService } from './tasks-service.js'
import type { ExtensionStore } from './types.js'

export function createExtensionsRouter(deps: {
  readonly auth: Pick<AuthService, 'authenticatePrincipal'>
  readonly store: ExtensionStore
  readonly policies: PolicyRepository
  readonly tasks: TasksService
  readonly escalations: EscalationsService
  readonly sla: SlaService
  readonly clock: SimulatedClock
}) {
  const { auth, store, policies, tasks, escalations, sla, clock } = deps
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  // --- X03: Department Tasks & Hand-off Loops ---

  router.get(routes.tasks.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const items = await tasks.listTasks(caller, params.data.id)
      res.json(routes.tasks.response.parse({ data: items }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.createTask.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.createTask.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid task creation payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const created = await tasks.createTask(caller, params.data.id, {
        title: body.data.title,
        departmentId: body.data.departmentId,
        owner: body.data.owner,
        dueAt: body.data.dueAt,
        required: body.data.required,
        dependsOnTaskIds: body.data.dependsOnTaskIds,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.status(routes.createTask.status).json(routes.createTask.response.parse({ data: created }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.updateTaskStatus.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.updateTaskStatus.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid task status payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await tasks.updateTaskStatus(caller, params.data.id, {
        status: body.data.status,
        progressNote: body.data.progressNote,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.updateTaskStatus.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.transferTask.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.transferTask.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid task transfer payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await tasks.transferTask(caller, params.data.id, {
        toDepartmentId: body.data.toDepartmentId,
        toOwner: body.data.toOwner,
        reason: body.data.reason,
        progressNote: body.data.progressNote,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.transferTask.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  // --- X07: Escalation & Simulated Clock ---

  router.get(routes.grievanceEscalation.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const state = await escalations.getEscalationState(caller, params.data.id)
      res.json(routes.grievanceEscalation.response.parse({ data: state }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.checkEscalation.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.checkEscalation.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid escalation check payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const state = await escalations.checkEscalation(caller, params.data.id, {
        idempotencyKey: body.data.idempotencyKey,
        reason: body.data.reason,
      })
      res.json(routes.checkEscalation.response.parse({ data: state }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.slaClock.path, authenticated, staffOnly, (_req, res) => {
    res.json(routes.slaClock.response.parse({ data: clock.getState() }))
  })

  router.post(routes.advanceSlaClock.path, authenticated, staffOnly, (req, res) => {
    const body = routes.advanceSlaClock.input.safeParse(req.body)
    if (!body.success) return sendDomainError(res, 'VALIDATION', 'Invalid simulated clock payload')
    if (body.data.reset) {
      return res.json(routes.advanceSlaClock.response.parse({ data: clock.reset() }))
    }
    if (body.data.advanceSeconds === undefined) {
      return sendDomainError(res, 'VALIDATION', 'Provide advanceSeconds or reset: true')
    }
    return res.json(routes.advanceSlaClock.response.parse({ data: clock.advanceSeconds(body.data.advanceSeconds) }))
  })

  // --- Holistic Priority, Priority Override & Work-Order History ---

  router.get(routes.grievancePriority.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const principal = getPrincipal(res)!
      const grievance = await store.getGrievance(params.data.id)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
      if (
        !canAccessGrievance(principal, {
          citizenId: grievance.citizenId,
          departmentId: grievance.departmentId,
          identityHiding: grievance.identityHiding,
        })
      ) {
        throw new DomainError('FORBIDDEN', 'Not authorized to view priority assessment')
      }
      const policy = grievance.categoryId ? await policies.getCategoryById(grievance.categoryId) : null
      const assessment = sla.evaluatePriority({
        categoryDefaultPriority: policy?.defaultPriority ?? grievance.priority,
        sentiment: grievance.sentiment,
      })
      res.json(routes.grievancePriority.response.parse({ data: assessment }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.overrideGrievancePriority.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.overrideGrievancePriority.input.safeParse(req.body)
    if (!params.success || !body.success) return sendDomainError(res, 'VALIDATION', 'Invalid priority override payload')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const result = await sla.overridePriority(caller, params.data.id, {
        priority: body.data.priority,
        reason: body.data.reason,
        expectedVersion: body.data.expectedVersion,
        idempotencyKey: body.data.idempotencyKey,
      })
      res.json(routes.overrideGrievancePriority.response.parse({ data: result }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.grievanceWorkOrders.path, authenticated, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const principal = getPrincipal(res)!
      const grievance = await store.getGrievance(params.data.id)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
      if (
        !canAccessGrievance(principal, {
          citizenId: grievance.citizenId,
          departmentId: grievance.departmentId,
          identityHiding: grievance.identityHiding,
        })
      ) {
        throw new DomainError('FORBIDDEN', 'Not authorized to view work order history')
      }
      const items = await store.listWorkOrdersByGrievance(params.data.id)
      res.json(routes.grievanceWorkOrders.response.parse({ data: items }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
