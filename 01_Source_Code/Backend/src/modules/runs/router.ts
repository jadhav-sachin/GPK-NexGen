import { Router } from 'express'
import { pathParams, routes, type RouteResponse } from '@nivaran/contracts'
import { isValidTraceId } from '../../ai/tracing/index.js'
import type { RunStore, StoredAgentRun } from '../../ai/workflow/index.js'
import { getPrincipal, requireAuth, requireRole, type AuthService, type TrustedPrincipal } from '../auth/index.js'
import { makeHumanCaller, type GrievanceService } from '../grievances/index.js'
import {
  DomainError,
  decodeTimeCursor,
  encodeTimeCursor,
  handleDomainError,
  parseQueryObject,
  requestIdOf,
  sendDomainError,
} from '../policy/index.js'

const MAX_LIST_LIMIT = 100
const TERMINAL_STATES = new Set(['SUCCEEDED', 'FAILED', 'REVIEW'])

type RunDto = RouteResponse<'run'>['data']

function toRunDto(row: StoredAgentRun): RunDto {
  const safeTraceId = isValidTraceId(row.traceId) ? row.traceId : null
  return {
    runId: row.runId,
    grievanceId: row.grievanceId,
    conversationId: row.conversationId,
    state: row.state,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    traceId: safeTraceId,
    traceUrl: safeTraceId ? `https://cloud.langfuse.com/trace/${safeTraceId}` : null,
    policyVersion: row.policyVersion ?? null,
  }
}

async function canAccessRun(
  principal: TrustedPrincipal,
  requestId: string,
  row: StoredAgentRun,
  grievances: GrievanceService,
): Promise<boolean> {
  if (!principal.profile.active) return false
  if (principal.profile.role === 'admin') return true
  if (principal.profile.role !== 'officer') return false
  if (!row.grievanceId) return false
  try {
    await grievances.getGrievanceDetail(makeHumanCaller(principal, requestId), row.grievanceId)
    return true
  } catch (error) {
    if (error instanceof DomainError && (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND')) {
      return false
    }
    throw error
  }
}

export function createRunsRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  runs: RunStore,
  grievances: GrievanceService,
) {
  const router = Router()
  const authenticated = requireAuth(auth)
  const staffOnly = requireRole(['officer', 'admin'])

  router.get(routes.runs.path, authenticated, staffOnly, async (req, res) => {
    const query = routes.runs.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!query.success) return sendDomainError(res, 'VALIDATION', 'Invalid runs query')
    try {
      if (!runs.listRuns) return sendDomainError(res, 'DEPENDENCY_UNAVAILABLE', 'Run listing unavailable')
      const principal = getPrincipal(res)!
      const reqId = requestIdOf(res)
      const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, query.data.limit))
      const decoded = query.data.cursor ? decodeTimeCursor(query.data.cursor) : null
      if (query.data.cursor && !decoded) return sendDomainError(res, 'VALIDATION', 'Invalid pagination cursor')

      if (principal.profile.role === 'admin') {
        const page = await runs.listRuns({ cursor: decoded, limit })
        return res.json(routes.runs.response.parse({
          data: page.items.map(toRunDto),
          meta: { nextCursor: page.nextCursor },
        }))
      }

      if (!principal.profile.departmentId) {
        return res.json(routes.runs.response.parse({
          data: [],
          meta: { nextCursor: null },
        }))
      }

      if (runs.listRunsByDepartment) {
        const page = await runs.listRunsByDepartment({
          departmentId: principal.profile.departmentId,
          cursor: decoded,
          limit,
        })
        return res.json(routes.runs.response.parse({
          data: page.items.map(toRunDto),
          meta: { nextCursor: page.nextCursor },
        }))
      }

      const collected: StoredAgentRun[] = []
      let scanCursor = decoded
      let moreAvailable = true
      let lastScanned: StoredAgentRun | null = null

      while (collected.length < limit && moreAvailable) {
        const batch = await runs.listRuns({ cursor: scanCursor, limit: Math.min(MAX_LIST_LIMIT, limit * 2) })
        if (batch.items.length === 0) {
          moreAvailable = false
          break
        }
        for (const item of batch.items) {
          lastScanned = item
          if (await canAccessRun(principal, reqId, item, grievances)) {
            collected.push(item)
            if (collected.length >= limit) break
          }
        }
        if (collected.length >= limit) {
          moreAvailable =
            batch.nextCursor !== null ||
            (lastScanned !== null && batch.items[batch.items.length - 1]?.runId !== lastScanned.runId)
          break
        }
        if (!batch.nextCursor) {
          moreAvailable = false
          break
        }
        scanCursor = decodeTimeCursor(batch.nextCursor)
        if (!scanCursor) {
          moreAvailable = false
          break
        }
      }

      const last = collected[collected.length - 1]
      res.json(routes.runs.response.parse({
        data: collected.map(toRunDto),
        meta: { nextCursor: moreAvailable && last ? encodeTimeCursor(last.startedAt, last.runId) : null },
      }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.run.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    if (!params.success) return sendDomainError(res, 'VALIDATION', 'Invalid run ID')
    try {
      const principal = getPrincipal(res)!
      const reqId = requestIdOf(res)
      const found = await runs.getRun(params.data.id)
      if (!found) return sendDomainError(res, 'NOT_FOUND', 'Run not found')
      if (!(await canAccessRun(principal, reqId, found, grievances))) {
        return sendDomainError(res, 'FORBIDDEN', 'Not authorized to access this run')
      }
      res.json(routes.run.response.parse({ data: toRunDto(found) }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  router.get(routes.runEvents.path, authenticated, staffOnly, async (req, res) => {
    const params = pathParams.safeParse(req.params)
    const query = routes.runEvents.input.safeParse(parseQueryObject(req.query as Record<string, unknown>))
    if (!params.success || !query.success) return sendDomainError(res, 'VALIDATION', 'Invalid run events query')
    try {
      const principal = getPrincipal(res)!
      const reqId = requestIdOf(res)
      const found = await runs.getRun(params.data.id)
      if (!found) return sendDomainError(res, 'NOT_FOUND', 'Run not found')
      if (!(await canAccessRun(principal, reqId, found, grievances))) {
        return sendDomainError(res, 'FORBIDDEN', 'Not authorized to access this run')
      }
      const events = await runs.listRunEvents(found.runId)
      const slice = events.slice(0, query.data.limit)
      const pollAfterMs = TERMINAL_STATES.has(found.state) ? 60_000 : 2_000
      res.json(routes.runEvents.response.parse({
        data: {
          events: slice.map(ev => ({
            eventId: ev.eventId,
            runId: ev.runId,
            sequence: ev.sequence,
            step: ev.step,
            state: ev.state,
            at: ev.createdAt,
            reason: ev.reason,
            evidenceIds: ev.evidenceIds.slice(0, 5),
          })),
          pollAfterMs,
        },
      }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  return router
}
