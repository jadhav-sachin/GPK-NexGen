import { Router } from 'express'
import { routes } from '@nivaran/contracts'
import { requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import type { HistoryService } from './service.js'

export function createHistoryRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  history: HistoryService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.history.path, authenticated, staffOnly, async (req, res) => {
    const parsed = routes.history.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid history search query')
    try {
      const result = await history.search(
        {
          query: parsed.data.query,
          categoryId: parsed.data.categoryId,
          cursor: parsed.data.cursor,
          limit: parsed.data.limit,
        },
        { requestId: requestIdOf(res) },
      )
      const data = result.items.map(item => ({
        sourceId: item.sourceId,
        snippet: item.snippet,
        similarity: item.similarity,
        retrieval: item.retrieval,
      }))
      res.json(routes.history.response.parse({ data, meta: { nextCursor: result.nextCursor } }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
