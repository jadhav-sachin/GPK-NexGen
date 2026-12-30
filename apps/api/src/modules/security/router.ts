import { Router } from 'express'
import { z } from 'zod'
import {
  apiPrefix,
  policyLiveResponses,
  securityEventsQuery,
} from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { handleDomainError, parseQueryObject, requestIdOf, sendDomainError } from '../policy/index.js'
import { authorizeToolAction, inspectUntrustedContent } from './guard.js'
import type { SecurityEventStore } from './store.js'

const inspectBody = z.strictObject({
  text: z.string().min(1).max(8000),
  recordEvent: z.boolean().optional(),
  requestedTool: z.string().trim().max(128).optional(),
  grievanceId: z.uuid().optional(),
})

export function createSecurityRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  store: SecurityEventStore,
) {
  const router = Router()

  router.get(
    `${apiPrefix}/admin/security/events`,
    requireAuth(auth),
    requireRole(['admin']),
    async (req, res) => {
      const parsed = securityEventsQuery.safeParse(parseQueryObject(req.query as Record<string, unknown>))
      if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid security event query')
      try {
        const result = await store.list({
          outcome: parsed.data.outcome,
          severity: parsed.data.severity,
          cursor: parsed.data.cursor,
          limit: parsed.data.limit,
        })
        res.json(policyLiveResponses.securityEvents.parse({
          data: result.items,
          meta: { nextCursor: result.nextCursor },
        }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  router.post(
    `${apiPrefix}/security/inspect`,
    requireAuth(auth),
    async (req, res) => {
      const parsed = inspectBody.safeParse(req.body)
      if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid inspection payload')
      try {
        const principal = getPrincipal(res)!
        const result = inspectUntrustedContent(parsed.data.text)
        const requestId = requestIdOf(res)

        if (parsed.data.recordEvent && result.flagged) {
          await store.record({
            requestId,
            actor: principal.profile.role,
            action: 'untrusted_content_inspection',
            tool: parsed.data.requestedTool ?? null,
            outcome: 'FLAGGED',
            severity: result.severity ?? 'HIGH',
            signals: result.signals,
            sanitizedReason: result.sanitizedSummary,
            grievanceId: parsed.data.grievanceId ?? null,
          })
        }

        if (parsed.data.requestedTool) {
          const authCheck = authorizeToolAction({
            actor: principal.profile.role,
            principal,
            tool: parsed.data.requestedTool,
          })
          if (!authCheck.allowed) {
            await store.record({
              requestId,
              actor: principal.profile.role,
              action: 'tool_authorization_check',
              tool: parsed.data.requestedTool,
              outcome: 'DENIED',
              severity: 'HIGH',
              signals: [authCheck.signal],
              sanitizedReason: authCheck.sanitizedReason,
              grievanceId: parsed.data.grievanceId ?? null,
            })
          }
        }

        res.json(policyLiveResponses.inspect.parse({ data: result }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  return router
}
