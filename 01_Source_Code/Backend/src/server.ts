import { createClient } from '@supabase/supabase-js'
import { createFallbackIntakeExtractor, createGeminiIntakeExtractor } from './ai/intake/index.js'
import { createClients } from './ai/providers/clients.js'
import { createPgRunStore, createWorkflowOrchestrator } from './ai/workflow/index.js'
import { AI_SYSTEM_ACTOR, createAuthService, createPgProfileRepository, createSupabaseAuthGateway } from './modules/auth/index.js'
import { createAnalyticsService, createPgAnalyticsStore } from './modules/analytics/index.js'
import { createSimulatedDispatchAdapter } from './modules/dispatch/index.js'
import { createGrievanceService, createPgGrievanceStore } from './modules/grievances/index.js'
import {
  createFieldVerificationService,
  createPgFieldVerificationStore,
} from './modules/field-verification/index.js'
import {
  createGeminiEmbeddingProvider,
  createHistoryService,
  createPgHistoryStore,
} from './modules/history/index.js'
import {
  createHotspotService,
  createPgHotspotStore,
} from './modules/hotspots/index.js'
import { createIncidentService, createPgIncidentStore } from './modules/incidents/index.js'
import { createIntakeService, createPgConversationStore } from './modules/intake/index.js'
import { createPgPolicyRepository } from './modules/policy/index.js'
import { createPgLivePolicyStore } from './modules/policy-live/index.js'
import { createPgSecurityEventStore } from './modules/security/index.js'
import { createPgSlaStore, createSlaScheduler, createSlaService } from './modules/sla/index.js'
import { createPgSilentCitizenStore, createSilentCitizenService } from './modules/silent-citizens/index.js'
import {
  createEscalationsService,
  createPgExtensionStore,
  createSimulatedClock,
  createTasksService,
} from './modules/extensions/index.js'
import { createApp } from './app.js'
import { createTracing } from './ai/tracing/index.js'
import { loadSettings } from './config/env.js'
import { connectDatabase, resolveDevDatabaseHost } from './lib/database.js'

async function start() {
  const settings = loadSettings()
  const resolvedHost = await resolveDevDatabaseHost(settings)
  const database = connectDatabase(settings, resolvedHost)
  const tracing = createTracing(settings)
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, AUTH_RECOVERY_EMAIL: email } = settings
  const profiles = database ? createPgProfileRepository(database.pool) : undefined
  const auth = url && key && profiles ? createAuthService({
    supabaseUrl: url, webOrigin: settings.WEB_ORIGIN, profiles,
    allowedRecoveryEmails: new Set(email ? [email] : []),
    gateway: createSupabaseAuthGateway(() => createClient(url, key, { auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    } }), url, key),
  }) : undefined
  const domain = auth && database ? (() => {
    const policies = createPgPolicyRepository(database.pool)
    const policyLive = createPgLivePolicyStore(database.pool)
    const security = createPgSecurityEventStore(database.pool)
    const store = createPgGrievanceStore(database.pool)
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const clock = createSimulatedClock()
    const extensionStore = createPgExtensionStore(database.pool)
    const tasks = createTasksService({ store: extensionStore, policies, now: () => clock.now() })
    const escalations = createEscalationsService({
      store: extensionStore,
      policies,
      dispatchAdapter,
      now: () => clock.now(),
      resolveDepartmentOfficer: (departmentId, level) =>
        profiles?.findActiveDepartmentOfficer?.(departmentId, level) ?? Promise.resolve(null),
    })
    const grievances = createGrievanceService({
      store,
      policies,
      dispatchAdapter,
      now: () => clock.now(),
      hasOpenRequiredTasks: grievanceId => tasks.hasOpenRequiredTasks(grievanceId),
      onDisputeReopened: input => escalations.handleDisputeReopened(input).then(() => undefined),
    })
    const clients = createClients(settings)
    const extractor = clients.gemini
      ? createGeminiIntakeExtractor(clients.gemini, settings.GEMINI_MODEL)
      : settings.NODE_ENV === 'production'
        ? undefined
        : (() => {
            console.warn('GEMINI_API_KEY not configured; using deterministic development intake fallback extractor.')
            return createFallbackIntakeExtractor()
          })()
    const embedder = clients.gemini
      ? createGeminiEmbeddingProvider({
          client: clients.gemini,
          model: settings.EMBEDDING_MODEL,
          dimensions: settings.EMBEDDING_DIMENSIONS,
        })
      : undefined
    const history = createHistoryService({
      store: createPgHistoryStore(database.pool),
      embedder,
      tracing,
    })
    const incidents = createIncidentService({
      store: createPgIncidentStore(database.pool),
      embedder,
    })
    const fieldVerification = createFieldVerificationService({
      store: createPgFieldVerificationStore(database.pool),
      grievances,
      policyLive,
      gemini: clients.gemini,
      geminiModel: settings.GEMINI_MODEL,
      onRouteToHumanReview: async ({ grievanceId, expectedVersion, verificationId, verdict, requestId, reason }) => {
        await grievances.routeFailedActionToReview(
          { kind: 'system', actor: AI_SYSTEM_ACTOR, requestId },
          grievanceId,
          {
            expectedVersion,
            idempotencyKey: `field-review:${verificationId}`,
            summary: reason,
            reason: verdict === 'DOUBTFUL' ? 'CONFLICTING_EVIDENCE' : 'UNCERTAIN',
          },
        )
      },
    })
    const hotspots = createHotspotService({
      store: createPgHotspotStore(database.pool),
      gemini: clients.gemini,
      geminiModel: settings.GEMINI_MODEL,
    })
    const sla = createSlaService({
      store: createPgSlaStore(database.pool),
      policies,
      dispatchAdapter,
      now: () => clock.now(),
    })
    const analytics = createAnalyticsService({
      store: createPgAnalyticsStore(database.pool),
    })
    const silentCitizens = createSilentCitizenService({
      store: createPgSilentCitizenStore(database.pool),
      now: () => clock.now(),
    })
    const slaScheduler = createSlaScheduler({
      scanFn: () => sla.scanOnce(),
      onError: error => {
        const code =
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
            ? error.code
            : 'UNKNOWN'
        console.warn('SLA monitor scan failed', { code })
      },
    })
    const runs = createPgRunStore(database.pool)
    const orchestrator = createWorkflowOrchestrator({
      runs,
      grievances,
      policies,
      history,
      dispatchAdapter,
      tracing,
      security,
      gemini: clients.gemini,
      geminiModel: settings.GEMINI_MODEL,
    })
    let draining = false
    let drainAgain = false
    let activeDrain: Promise<void> | null = null
    let stopping = false
    const triggerAssignmentDrain = () => {
      if (stopping) return
      if (draining) {
        drainAgain = true
        return
      }
      draining = true
      activeDrain = (async () => {
        try {
          do {
            drainAgain = false
            const result = await orchestrator.processNext()
            if (result.status !== 'IDLE') {
              drainAgain = true
              if (
                result.grievanceId &&
                (result.status === 'RESOLVED' || result.status === 'ASSIGNED' || result.status === 'REVIEW')
              ) {
                try {
                  await incidents.detectCandidatesForGrievance(result.grievanceId, { runId: result.runId })
                } catch (err) {
                  const code =
                    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(err.code)
                      ? err.code
                      : 'UNKNOWN'
                  console.warn('Incident candidate detection failed', { code })
                }
              }
            }
          } while (drainAgain && !stopping)
        } catch (error) {
          const rawCode =
            error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
              ? error.code
              : null
          const msg = error instanceof Error ? error.message : ''
          const code = rawCode ?? (/timeout/i.test(msg) ? 'TIMEOUT' : /terminated|closed/i.test(msg) ? 'CONN_TERMINATED' : 'UNKNOWN')
          console.warn('Workflow orchestrator drain failed', { code })
        } finally {
          draining = false
          activeDrain = null
        }
      })()
    }
    const drainTimer = setInterval(() => triggerAssignmentDrain(), 10_000)
    drainTimer.unref()
    const intake = extractor
      ? createIntakeService({
          store: createPgConversationStore(database.pool),
          policies,
          grievances,
          extractor,
          runs,
          tracing,
          // Confidence is intentionally omitted until extractor/contract carries real model confidence,
          // so live confirmations fail closed to HUMAN_REVIEW (UNCERTAIN) per R04/N03.
          onRunEnqueued: () => triggerAssignmentDrain(),
          onExtractorFallback: ({ requestId, reason }) => {
            console.warn('Intake extractor fallback triggered', { requestId, reason })
          },
        })
      : undefined
    return {
      policies,
      grievances,
      intake,
      history,
      incidents,
      hotspots,
      fieldVerification,
      sla,
      analytics,
      silentCitizens,
      runs,
      extensions: {
        store: extensionStore,
        tasks,
        escalations,
        clock,
      },
      policyLive,
      security,
      startDrain: () => {
        triggerAssignmentDrain()
        slaScheduler.start()
      },
      stopDrain: async () => {
        stopping = true
        clearInterval(drainTimer)
        await Promise.allSettled([activeDrain, slaScheduler.stop()])
      },
    }
  })() : undefined
  const app = createApp({ database, tracing, auth, profiles, dbPool: database?.pool, domain })
  const host = settings.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
  const server = app.listen(settings.PORT, host, error => {
    if (error) {
      console.error('API listener failed')
      process.exitCode = 1
      return
    }
    console.info('API listening on port', settings.PORT)
    if (!auth) {
      console.warn('Authentication routes disabled: set DATABASE_URL, SUPABASE_URL, and SUPABASE_ANON_KEY in Other_Files/.env.')
    }
    domain?.startDrain()
  })
  function shutdown() {
    const timer = setTimeout(() => {
      console.warn('Forced API shutdown after timeout')
      process.exit(1)
    }, 10_000)
    timer.unref()
    server.close(() => {
      void Promise.resolve(domain?.stopDrain())
        .finally(() => Promise.allSettled([database?.close(), tracing?.shutdown()]))
        .finally(() => clearTimeout(timer))
    })
    server.closeAllConnections?.()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

start().catch(error => {
  const message = error instanceof Error ? error.message : ''
  console.error(/^Invalid configuration: [A-Z_, ]+$/.test(message) ? message : 'API configuration failed')
  process.exitCode = 1
})
