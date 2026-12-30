import { createHash } from 'node:crypto'
import type {
  AppendRunEventInput,
  CreateRunRecord,
  RecordToolExecutionInput,
  RunStore,
  RunTx,
  StoredAgentRun,
  StoredRunEvent,
  StoredToolExecution,
  UpdateRunPatch,
} from './types.js'

function leaseExhaustedEventId(runId: string): string {
  const hex = createHash('sha256').update(`${runId}:event_lease_exhausted`).digest('hex')
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variantNibble}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export function createInMemoryRunStore(deps?: {
  readonly getGrievanceScope?: (
    grievanceId: string,
  ) => { readonly departmentId: string | null; readonly identityHiding: boolean } | null
}): RunStore {
  let runs = new Map<string, StoredAgentRun>()
  let events: StoredRunEvent[] = []
  let executions: StoredToolExecution[] = []
  let txQueue: Promise<unknown> = Promise.resolve()

  function buildTx(draft: {
    runs: Map<string, StoredAgentRun>
    events: StoredRunEvent[]
    executions: StoredToolExecution[]
  }): RunTx {
    return {
      async getRunForUpdate(runId) {
        return draft.runs.get(runId) ?? null
      },
      async getRunByIdempotencyKey(idempotencyKey) {
        for (const run of draft.runs.values()) {
          if (run.idempotencyKey === idempotencyKey) return run
        }
        return null
      },
      async insertRun(record: CreateRunRecord) {
        for (const existing of draft.runs.values()) {
          if (existing.idempotencyKey === record.idempotencyKey) {
            throw Object.assign(new Error('Duplicate run idempotency key'), { code: '23505' })
          }
          if (
            record.grievanceId &&
            existing.grievanceId === record.grievanceId &&
            existing.workflow === record.workflow
          ) {
            throw Object.assign(new Error('Duplicate workflow run for grievance'), { code: '23505' })
          }
        }
        const created: StoredAgentRun = {
          runId: record.runId,
          grievanceId: record.grievanceId,
          conversationId: record.conversationId,
          workflow: record.workflow,
          state: record.state,
          checkpoint: record.checkpoint ?? {},
          traceId: record.traceId,
          requestId: record.requestId,
          policyVersion: record.policyVersion,
          idempotencyKey: record.idempotencyKey,
          attempts: 0,
          maxAttempts: record.maxAttempts ?? 3,
          leaseOwner: null,
          leaseExpiresAt: null,
          nextAttemptAt: record.at,
          lastErrorCode: null,
          startedAt: record.at,
          finishedAt: null,
          updatedAt: record.at,
        }
        draft.runs.set(created.runId, created)
        return created
      },
      async updateRun(runId: string, patch: UpdateRunPatch) {
        const existing = draft.runs.get(runId)
        if (!existing) return null
        const updated: StoredAgentRun = {
          ...existing,
          ...(patch.state !== undefined ? { state: patch.state } : {}),
          ...(patch.checkpoint !== undefined ? { checkpoint: patch.checkpoint } : {}),
          ...(patch.traceId !== undefined ? { traceId: patch.traceId } : {}),
          ...(patch.policyVersion !== undefined ? { policyVersion: patch.policyVersion } : {}),
          ...(patch.leaseOwner !== undefined ? { leaseOwner: patch.leaseOwner } : {}),
          ...(patch.leaseExpiresAt !== undefined ? { leaseExpiresAt: patch.leaseExpiresAt } : {}),
          ...(patch.nextAttemptAt !== undefined ? { nextAttemptAt: patch.nextAttemptAt } : {}),
          ...(patch.lastErrorCode !== undefined ? { lastErrorCode: patch.lastErrorCode } : {}),
          ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
          updatedAt: patch.updatedAt,
        }
        draft.runs.set(runId, updated)
        return updated
      },
      async updateRunIfLeased(runId: string, expectedLeaseOwner: string, patch: UpdateRunPatch) {
        const existing = draft.runs.get(runId)
        if (!existing || existing.state !== 'RUNNING' || existing.leaseOwner !== expectedLeaseOwner) {
          return null
        }
        return this.updateRun(runId, patch)
      },
      async nextEventSequence(runId: string) {
        let max = 0
        for (const ev of draft.events) {
          if (ev.runId === runId && ev.sequence > max) max = ev.sequence
        }
        return max + 1
      },
      async appendRunEvent(input: AppendRunEventInput) {
        const existing = draft.events.find(ev => ev.eventId === input.eventId)
        if (existing) return existing
        const sequence = await this.nextEventSequence(input.runId)
        const created: StoredRunEvent = {
          eventId: input.eventId,
          runId: input.runId,
          sequence,
          step: input.step,
          state: input.state,
          reason: input.reason,
          evidenceIds: [...(input.evidenceIds ?? [])],
          metadata: { ...(input.metadata ?? {}) },
          createdAt: input.at,
        }
        draft.events.push(created)
        return created
      },
      async recordToolExecution(entry: RecordToolExecutionInput) {
        for (const existing of draft.executions) {
          if (existing.idempotencyKey === entry.idempotencyKey) return existing
        }
        const created: StoredToolExecution = {
          executionId: entry.executionId,
          runId: entry.runId,
          tool: entry.tool,
          arguments: { ...entry.arguments },
          result: { ...entry.result },
          outcome: entry.outcome,
          idempotencyKey: entry.idempotencyKey,
          createdAt: entry.at,
        }
        draft.executions.push(created)
        return created
      },
    }
  }

  return {
    withTransaction<T>(fn: (tx: RunTx) => Promise<T>): Promise<T> {
      const pending = txQueue.then(async () => {
        const draft = {
          runs: structuredClone(runs),
          events: structuredClone(events),
          executions: structuredClone(executions),
        }
        const result = await fn(buildTx(draft))
        runs = draft.runs
        events = draft.events
        executions = draft.executions
        return result
      })
      txQueue = pending.catch(() => {})
      return pending
    },

    async claimNextRun({ leaseOwner, leaseDurationMs, nowIso }) {
      const nowMs = Date.parse(nowIso)
      const candidates = [...runs.values()]
        .filter(run => {
          if (run.workflow !== 'ASSIGNMENT') return false
          if (run.attempts >= run.maxAttempts && run.state !== 'SUCCEEDED' && run.state !== 'REVIEW') {
            return false
          }
          if (run.state === 'PENDING' || run.state === 'RETRY') {
            return Date.parse(run.nextAttemptAt) <= nowMs
          }
          if (run.state === 'RUNNING' && run.leaseExpiresAt) {
            return Date.parse(run.leaseExpiresAt) <= nowMs
          }
          return false
        })
        .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))

      const target = candidates[0]
      if (!target) return null
      const claimed: StoredAgentRun = {
        ...target,
        state: 'RUNNING',
        attempts: target.attempts + 1,
        leaseOwner,
        leaseExpiresAt: new Date(nowMs + leaseDurationMs).toISOString(),
        updatedAt: nowIso,
      }
      runs.set(claimed.runId, claimed)
      return structuredClone(claimed)
    },

    async reapExhaustedRuns(nowIso) {
      const nowMs = Date.parse(nowIso)
      const reaped: StoredAgentRun[] = []
      const pending = txQueue.then(async () => {
        for (const run of runs.values()) {
          if (
            run.workflow === 'ASSIGNMENT' &&
            run.state === 'RUNNING' &&
            run.attempts >= run.maxAttempts &&
            run.leaseExpiresAt &&
            Date.parse(run.leaseExpiresAt) <= nowMs
          ) {
            const failed: StoredAgentRun = {
              ...run,
              state: 'FAILED',
              leaseOwner: null,
              leaseExpiresAt: null,
              lastErrorCode: 'LEASE_EXHAUSTED',
              finishedAt: nowIso,
              updatedAt: nowIso,
            }
            runs.set(run.runId, failed)
            const evId = leaseExhaustedEventId(run.runId)
            if (!events.some(ev => ev.eventId === evId)) {
              const maxSeq = events.reduce((m, ev) => (ev.runId === run.runId && ev.sequence > m ? ev.sequence : m), 0)
              events.push({
                eventId: evId,
                runId: run.runId,
                sequence: maxSeq + 1,
                step: 'EXECUTION',
                state: 'FAILED',
                reason: 'FAILED_ACTION',
                evidenceIds: [],
                metadata: { errorCode: 'LEASE_EXHAUSTED', attempts: run.attempts },
                createdAt: nowIso,
              })
            }
            reaped.push(structuredClone(failed))
          }
        }
        return reaped
      })
      txQueue = pending.catch(() => {})
      return pending
    },

    async getRun(runId) {
      const found = runs.get(runId)
      return found ? structuredClone(found) : null
    },

    async listRuns({ cursor, limit }) {
      const sorted = [...runs.values()].sort(
        (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.runId.localeCompare(a.runId),
      )
      const filtered = cursor
        ? sorted.filter(
            r =>
              r.startedAt < cursor.at ||
              (r.startedAt === cursor.at && r.runId < cursor.id),
          )
        : sorted
      const hasMore = filtered.length > limit
      const items = filtered.slice(0, limit).map(r => structuredClone(r))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last
          ? Buffer.from(JSON.stringify({ at: last.startedAt, id: last.runId }), 'utf8').toString('base64url')
          : null,
      }
    },

    ...(deps?.getGrievanceScope
      ? {
          async listRunsByDepartment({ departmentId, cursor, limit }) {
            const getScope = deps.getGrievanceScope!
            const sorted = [...runs.values()]
              .filter(r => {
                if (!r.grievanceId) return false
                const scope = getScope(r.grievanceId)
                return Boolean(scope && !scope.identityHiding && scope.departmentId === departmentId)
              })
              .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || b.runId.localeCompare(a.runId))
            const filtered = cursor
              ? sorted.filter(
                  r =>
                    r.startedAt < cursor.at ||
                    (r.startedAt === cursor.at && r.runId < cursor.id),
                )
              : sorted
            const hasMore = filtered.length > limit
            const items = filtered.slice(0, limit).map(r => structuredClone(r))
            const last = items[items.length - 1]
            return {
              items,
              nextCursor: hasMore && last
                ? Buffer.from(JSON.stringify({ at: last.startedAt, id: last.runId }), 'utf8').toString('base64url')
                : null,
            }
          },
        }
      : {}),

    async listRunEvents(runId) {
      return structuredClone(
        events.filter(ev => ev.runId === runId).sort((a, b) => a.sequence - b.sequence),
      )
    },

    async listToolExecutions(runId) {
      return structuredClone(
        executions
          .filter(ex => ex.runId === runId)
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
      )
    },
  }
}
