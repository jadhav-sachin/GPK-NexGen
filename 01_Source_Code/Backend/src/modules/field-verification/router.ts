import { Router } from 'express'
import { pathParams, routes } from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { makeHumanCaller } from '../grievances/index.js'
import { handleDomainError, requestIdOf, sendDomainError } from '../policy/index.js'
import type { FieldVerificationService } from './service.js'

export function createFieldVerificationRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  service: FieldVerificationService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.fieldEvidenceList.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid grievance ID')
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const items = await service.listForGrievance(caller, params.data.id)
      res.json(routes.fieldEvidenceList.response.parse({ data: items }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.submitFieldEvidence.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.submitFieldEvidence.input.safeParse(req.body)
    if (!params.success || !body.success) {
      return sendDomainError(res, 'VALIDATION', 'Invalid field evidence payload')
    }
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const created = await service.submitEvidence(caller, params.data.id, body.data)
      res.status(201).json(routes.submitFieldEvidence.response.parse({ data: created }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.post(routes.reviewFieldEvidence.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const body = routes.reviewFieldEvidence.input.safeParse(req.body)
    if (!params.success || !body.success) {
      return sendDomainError(res, 'VALIDATION', 'Invalid field evidence review payload')
    }
    try {
      const caller = makeHumanCaller(getPrincipal(res)!, requestIdOf(res))
      const updated = await service.reviewVerification(caller, params.data.id, body.data)
      res.json(routes.reviewFieldEvidence.response.parse({ data: updated }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
