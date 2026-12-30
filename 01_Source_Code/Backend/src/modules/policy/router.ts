import { Router } from 'express'
import { routes } from '@nivaran/contracts'
import { requireAuth, type AuthService } from '../auth/index.js'
import { handleDomainError, parseQueryObject, sendDomainError } from './errors.js'
import type { PolicyRepository } from './repository.js'

export function createPolicyRouter(auth: Pick<AuthService, 'authenticatePrincipal'>, policyRepo: PolicyRepository) {
  const router = Router()

  router.get(routes.categories.path, requireAuth(auth), async (req, res) => {
    const parsed = routes.categories.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid query parameters')
    try {
      const { items, nextCursor } = await policyRepo.listCategories({
        cursor: parsed.data.cursor,
        limit: parsed.data.limit,
      })
      res.json(routes.categories.response.parse({ data: items, meta: { nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.departments.path, requireAuth(auth), async (req, res) => {
    const parsed = routes.departments.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid query parameters')
    try {
      const { items, nextCursor } = await policyRepo.listDepartments({
        cursor: parsed.data.cursor,
        limit: parsed.data.limit,
      })
      res.json(routes.departments.response.parse({ data: items, meta: { nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
