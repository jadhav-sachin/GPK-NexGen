import { randomUUID } from 'node:crypto'
import express, { type ErrorRequestHandler, type Response } from 'express'
import { apiPrefix, errorEnvelope, errorStatus, routes, type ErrorCode } from '@nivaran/contracts'
import type { TraceBoundary } from './ai/tracing/index.js'
import { createAdminStaffRouter, createAuthRouter, type AuthService, type ProfileRepository } from './modules/auth/index.js'
import { createAnalyticsRouter, type AnalyticsService } from './modules/analytics/index.js'
import { createGrievancesRouter, type GrievanceService } from './modules/grievances/index.js'
import { createFieldVerificationRouter, type FieldVerificationService } from './modules/field-verification/index.js'
import { createHistoryRouter, type HistoryService } from './modules/history/index.js'
import { createHotspotsRouter, type HotspotService } from './modules/hotspots/index.js'
import { createIncidentsRouter, type IncidentService } from './modules/incidents/index.js'
import { createIntakeRouter, type IntakeService } from './modules/intake/index.js'
import { createNotificationsRouter } from './modules/notifications/index.js'
import { createPolicyRouter, type PolicyRepository } from './modules/policy/index.js'
import { createPolicyLiveRouter, type LivePolicyStore } from './modules/policy-live/index.js'
import { createReviewsRouter } from './modules/reviews/index.js'
import { createRunsRouter } from './modules/runs/index.js'
import { createSecurityRouter, createDefaultRateLimiters, type SecurityEventStore } from './modules/security/index.js'
import { createSilentCitizensRouter, type SilentCitizenService } from './modules/silent-citizens/index.js'
import { createSlaRouter, type SlaService } from './modules/sla/index.js'
import {
  createExtensionsRouter,
  type EscalationsService,
  type ExtensionStore,
  type SimulatedClock,
  type TasksService,
} from './modules/extensions/index.js'
import type { RunStore } from './ai/workflow/index.js'

type Options = {
  database?: { check(): Promise<void> } | undefined
  tracing?: TraceBoundary | undefined
  auth?: AuthService | undefined
  profiles?: ProfileRepository | undefined
  dbPool?: import('pg').Pool | undefined
  rateLimiters?: ReturnType<typeof createDefaultRateLimiters> | undefined
  domain?: {
    policies: PolicyRepository
    grievances: GrievanceService
    intake?: IntakeService | undefined
    history?: HistoryService | undefined
    incidents?: IncidentService | undefined
    hotspots?: HotspotService | undefined
    fieldVerification?: FieldVerificationService | undefined
    sla?: SlaService | undefined
    analytics?: AnalyticsService | undefined
    silentCitizens?: SilentCitizenService | undefined
    runs?: RunStore | undefined
    policyLive?: LivePolicyStore | undefined
    security?: SecurityEventStore | undefined
    extensions?: {
      store: ExtensionStore
      tasks: TasksService
      escalations: EscalationsService
      clock: SimulatedClock
    } | undefined
  } | undefined
}

function failure(res: Response, code: ErrorCode, message: string) {
  const error = { code, message, requestId: res.locals.requestId }
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error }))
}

export function createApp({ database, tracing, auth, profiles, dbPool, domain, rateLimiters }: Options = {}) {
  const app = express()
  const limiters = rateLimiters ?? createDefaultRateLimiters()
  const onRateLimited = (action: string) => (req: express.Request, res: express.Response, retryAfterSeconds: number) => {
    if (!domain?.security) return
    const principal = res.locals.principal as { profile?: { role?: 'citizen' | 'officer' | 'admin' } } | undefined
    void domain.security.record({
      requestId: typeof res.locals.requestId === 'string' ? res.locals.requestId : '00000000-0000-4000-8000-000000000000',
      actor: principal?.profile?.role ?? 'citizen',
      action,
      tool: null,
      outcome: 'RATE_LIMITED',
      severity: 'MEDIUM',
      signals: ['RATE_LIMIT_EXCEEDED'],
      sanitizedReason: `Bounded rate limit exceeded on ${req.method} ${req.path} (retryAfter=${retryAfterSeconds}s)`,
    }).catch(() => {})
  }
  app.disable('x-powered-by')
  app.disable('etag')
  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID()
    res.set({ 'X-Request-Id': res.locals.requestId, 'Cache-Control': 'no-store' })
    next()
  })
  // Share an in-flight query so concurrent public probes cannot exhaust the pool.
  let pending: Promise<void> | undefined
  app.get(routes.health.path, async (req, res) => {
    let finish: ReturnType<TraceBoundary['startHealth']> | undefined
    try {
      finish = tracing?.startHealth(res.locals.requestId)
    } catch { console.warn('Trace unavailable') }
    res.once('finish', () => {
      try { finish?.(res.statusCode) } catch { console.warn('Trace unavailable') }
    })
    if (!routes.health.input.safeParse(req.query).success) {
      return failure(res, 'VALIDATION', 'Invalid request')
    }
    if (database) {
      try {
        pending ??= database.check().finally(() => { pending = undefined })
        await pending
      } catch {
        return failure(res, 'DEPENDENCY_UNAVAILABLE', 'Service temporarily unavailable')
      }
    }
    res.json(routes.health.response.parse({ data: { status: database ? 'ready' : 'live' } }))
  })
  if (auth) {
    app.use(`${apiPrefix}/auth`, limiters.auth.middleware(onRateLimited('auth_rate_limit')), express.json({ limit: '16kb' }))
    app.use(createAuthRouter(auth))
    if (domain) {
      app.use(`${apiPrefix}/admin/policy-live`, express.json({ limit: '2mb' }))
      app.use(`${apiPrefix}/grievances/:id/field-evidence`, express.json({ limit: '8mb' }))
      app.use(`${apiPrefix}/conversations/:id/messages`, express.json({ limit: '6mb' }))
      app.use(apiPrefix, express.json({ limit: '64kb' }))
      app.use(routes.history.path, limiters.history.middleware(onRateLimited('history_search_rate_limit')))
      app.use(`${apiPrefix}/conversations/:id/messages`, limiters.messages.middleware(onRateLimited('conversation_message_rate_limit')))
      app.use(createPolicyRouter(auth, domain.policies))
      if (profiles) {
        app.use(createAdminStaffRouter({ auth, profiles, policies: domain.policies, db: dbPool }))
      }
      if (domain.policyLive) {
        app.use(createPolicyLiveRouter(auth, domain.policyLive, { securityStore: domain.security }))
      }
      if (domain.security) {
        app.use(createSecurityRouter(auth, domain.security))
      }
      app.use(createGrievancesRouter(auth, domain.grievances))
      app.use(createReviewsRouter(auth, domain.grievances))
      app.use(createNotificationsRouter(auth, domain.grievances))
      if (domain.history) {
        app.use(createHistoryRouter(auth, domain.history))
      }
      if (domain.fieldVerification) {
        app.use(createFieldVerificationRouter(auth, domain.fieldVerification))
      }
      if (domain.hotspots) {
        app.use(createHotspotsRouter(auth, domain.hotspots))
      }
      if (domain.incidents) {
        app.use(createIncidentsRouter(auth, domain.incidents))
      }
      if (domain.sla) {
        app.use(createSlaRouter(auth, domain.sla))
      }
      if (domain.analytics) {
        app.use(createAnalyticsRouter(auth, domain.analytics))
      }
      if (domain.silentCitizens) {
        app.use(createSilentCitizensRouter(auth, domain.silentCitizens))
      }
      if (domain.extensions && domain.sla) {
        app.use(
          createExtensionsRouter({
            auth,
            store: domain.extensions.store,
            policies: domain.policies,
            tasks: domain.extensions.tasks,
            escalations: domain.extensions.escalations,
            sla: domain.sla,
            clock: domain.extensions.clock,
          }),
        )
      }
      if (domain.runs) {
        app.use(createRunsRouter(auth, domain.runs, domain.grievances))
      }
      if (domain.intake) {
        app.use(createIntakeRouter(auth, domain.intake))
      }
    }
  } else {
    app.use(`${apiPrefix}/auth`, (_req, res) =>
      failure(res, 'DEPENDENCY_UNAVAILABLE', 'Authentication service is not configured'),
    )
  }
  app.use((_req, res) => failure(res, 'NOT_FOUND', 'Resource not found'))
  const onError: ErrorRequestHandler = (_error, _req, res, next) => {
    if (res.headersSent) return next(_error)
    if (_error?.type === 'entity.too.large') return failure(res, 'PAYLOAD_TOO_LARGE', 'Request too large')
    if (_error?.type === 'entity.parse.failed') return failure(res, 'VALIDATION', 'Invalid JSON')
    failure(res, 'INTERNAL', 'Unexpected error')
  }
  app.use(onError)
  return app
}
