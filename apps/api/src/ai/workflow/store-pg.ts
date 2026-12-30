import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type {
  AppendRunEventInput,
  AssignmentCheckpoint,
  CreateRunRecord,
  RecordToolExecutionInput,
  RunState,
  RunStep,
  RunStore,
  RunTx,
  RunWorkflow,
  StoredAgentRun,
  StoredRunEvent,
  StoredToolExecution,
  ToolOutcome,
  UpdateRunPatch,
} from './types.js'
import type { ReviewReason } from '../../modules/policy/index.js'

type RunRow = {
  run_id: string
  grievance_id: string | null
  conversation_id: string | null
  workflow: RunWorkflow
  state: RunState
  checkpoint: AssignmentCheckpoint | null
  trace_id: string | null
  request_id: string
  policy_version: string | null
  idempotency_key: string
  attempts: number
  max_attempts: number
  lease_owner: string | null
  lease_expires_at: Date | string | null
  next_attempt_at: Date | string
  last_error_code: string | null
  started_at: Date | string
  finished_at: Date | string | null
  updated_at: Date | string
}

type RunEventRow = {
  event_id: string
  run_id: string
  sequence: number
  step: RunStep
  state: RunState
  reason: ReviewReason | null
  evidence_ids: string[] | null
  metadata: Record<string, unknown> | null
  created_at: Date | string
}

type ToolExecutionRow = {
  execution_id: string
  run_id: string
  tool: string
  arguments: Record<string, unknown> | null
  result: Record<string, unknown> | null
  outcome: ToolOutcome
  idempotency_key: string
  created_at: Date | string
}

function leaseExhaustedEventId(runId: string): string {
  const hex = createHash('sha256').update(`${runId}:event_lease_exhausted`).digest('hex')
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variantNibble}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function mapRun(row: RunRow): StoredAgentRun {
  return {
    runId: row.run_id,
    grievanceId: row.grievance_id,
    conversationId: row.conversation_id,
    workflow: row.workflow,
    state: row.state,
    checkpoint: row.checkpoint ?? {},
    traceId: row.trace_id,
    requestId: row.request_id,
    policyVersion: row.policy_version,
    idempotencyKey: row.idempotency_key,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at ? iso(row.lease_expires_at) : null,
    nextAttemptAt: iso(row.next_attempt_at),
    lastErrorCode: row.last_error_code,
    startedAt: iso(row.started_at),
    finishedAt: row.finished_at ? iso(row.finished_at) : null,
    updatedAt: iso(row.updated_at),
  }
}

function mapEvent(row: RunEventRow): StoredRunEvent {
  return {
    eventId: row.event_id,
    runId: row.run_id,
    sequence: row.sequence,
    step: row.step,
    state: row.state,
    reason: row.reason,
    evidenceIds: Array.isArray(row.evidence_ids) ? row.evidence_ids : [],
    metadata: row.metadata ?? {},
    createdAt: iso(row.created_at),
  }
}

function mapExecution(row: ToolExecutionRow): StoredToolExecution {
  return {
    executionId: row.execution_id,
    runId: row.run_id,
    tool: row.tool,
    arguments: row.arguments ?? {},
    result: row.result ?? {},
    outcome: row.outcome,
    idempotencyKey: row.idempotency_key,
    createdAt: iso(row.created_at),
  }
}

export function createPgRunTx(client: PoolClient): RunTx {
  return {
    async getRunForUpdate(runId) {
      const res = await client.query<RunRow>(
        'SELECT * FROM public.agent_runs WHERE run_id = $1 FOR UPDATE',
        [runId],
      )
      return res.rows[0] ? mapRun(res.rows[0]) : null
    },
    async getRunByIdempotencyKey(idempotencyKey) {
      const res = await client.query<RunRow>(
        'SELECT * FROM public.agent_runs WHERE idempotency_key = $1',
        [idempotencyKey],
      )
      return res.rows[0] ? mapRun(res.rows[0]) : null
    },
    async insertRun(record: CreateRunRecord) {
      const res = await client.query<RunRow>(
        `INSERT INTO public.agent_runs (
           run_id, grievance_id, conversation_id, workflow, state, checkpoint,
           trace_id, request_id, policy_version, idempotency_key,
           attempts, max_attempts, next_attempt_at, started_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, 0, $11, $12, $12, $12)
         RETURNING *`,
        [
          record.runId,
          record.grievanceId,
          record.conversationId,
          record.workflow,
          record.state,
          JSON.stringify(record.checkpoint ?? {}),
          record.traceId,
          record.requestId,
          record.policyVersion,
          record.idempotencyKey,
          record.maxAttempts ?? 3,
          record.at,
        ],
      )
      return mapRun(res.rows[0]!)
    },
    async updateRun(runId: string, patch: UpdateRunPatch) {
      const sets: string[] = ['updated_at = $2']
      const vals: unknown[] = [runId, patch.updatedAt]
      const add = (col: string, value: unknown, cast = '') => {
        vals.push(value)
        sets.push(`${col} = $${vals.length}${cast}`)
      }
      if (patch.state !== undefined) add('state', patch.state)
      if (patch.checkpoint !== undefined) add('checkpoint', JSON.stringify(patch.checkpoint), '::jsonb')
      if (patch.traceId !== undefined) add('trace_id', patch.traceId)
      if (patch.policyVersion !== undefined) add('policy_version', patch.policyVersion)
      if (patch.leaseOwner !== undefined) add('lease_owner', patch.leaseOwner)
      if (patch.leaseExpiresAt !== undefined) add('lease_expires_at', patch.leaseExpiresAt)
      if (patch.nextAttemptAt !== undefined) add('next_attempt_at', patch.nextAttemptAt)
      if (patch.lastErrorCode !== undefined) add('last_error_code', patch.lastErrorCode)
      if (patch.finishedAt !== undefined) add('finished_at', patch.finishedAt)

      const res = await client.query<RunRow>(
        `UPDATE public.agent_runs SET ${sets.join(', ')} WHERE run_id = $1 RETURNING *`,
        vals,
      )
      return res.rows[0] ? mapRun(res.rows[0]) : null
    },
    async updateRunIfLeased(runId: string, expectedLeaseOwner: string, patch: UpdateRunPatch) {
      const sets: string[] = ['updated_at = $3']
      const vals: unknown[] = [runId, expectedLeaseOwner, patch.updatedAt]
      const add = (col: string, value: unknown, cast = '') => {
        vals.push(value)
        sets.push(`${col} = $${vals.length}${cast}`)
      }
      if (patch.state !== undefined) add('state', patch.state)
      if (patch.checkpoint !== undefined) add('checkpoint', JSON.stringify(patch.checkpoint), '::jsonb')
      if (patch.traceId !== undefined) add('trace_id', patch.traceId)
      if (patch.policyVersion !== undefined) add('policy_version', patch.policyVersion)
      if (patch.leaseOwner !== undefined) add('lease_owner', patch.leaseOwner)
      if (patch.leaseExpiresAt !== undefined) add('lease_expires_at', patch.leaseExpiresAt)
      if (patch.nextAttemptAt !== undefined) add('next_attempt_at', patch.nextAttemptAt)
      if (patch.lastErrorCode !== undefined) add('last_error_code', patch.lastErrorCode)
      if (patch.finishedAt !== undefined) add('finished_at', patch.finishedAt)

      const res = await client.query<RunRow>(
        `UPDATE public.agent_runs
         SET ${sets.join(', ')}
         WHERE run_id = $1 AND state = 'RUNNING' AND lease_owner = $2
         RETURNING *`,
        vals,
      )
      return res.rows[0] ? mapRun(res.rows[0]) : null
    },
    async nextEventSequence(runId: string) {
      const res = await client.query<{ next_seq: number }>(
        'SELECT COALESCE(MAX(sequence), 0) + 1 AS next_seq FROM public.agent_run_events WHERE run_id = $1',
        [runId],
      )
      return Number(res.rows[0]?.next_seq ?? 1)
    },
    async appendRunEvent(input: AppendRunEventInput) {
      // Lock the parent run row so concurrent appends serialize sequence numbering safely.
      await client.query('SELECT run_id FROM public.agent_runs WHERE run_id = $1 FOR UPDATE', [input.runId])
      const existing = await client.query<RunEventRow>(
        'SELECT * FROM public.agent_run_events WHERE event_id = $1',
        [input.eventId],
      )
      if (existing.rows[0]) return mapEvent(existing.rows[0])
      const sequence = await this.nextEventSequence(input.runId)
      const res = await client.query<RunEventRow>(
        `INSERT INTO public.agent_run_events (
           event_id, run_id, sequence, step, state, reason, evidence_ids, metadata, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING *`,
        [
          input.eventId,
          input.runId,
          sequence,
          input.step,
          input.state,
          input.reason,
          JSON.stringify(input.evidenceIds ?? []),
          JSON.stringify(input.metadata ?? {}),
          input.at,
        ],
      )
      if (res.rows[0]) return mapEvent(res.rows[0])
      const replay = await client.query<RunEventRow>(
        'SELECT * FROM public.agent_run_events WHERE event_id = $1',
        [input.eventId],
      )
      return mapEvent(replay.rows[0]!)
    },
    async recordToolExecution(entry: RecordToolExecutionInput) {
      const inserted = await client.query<ToolExecutionRow>(
        `INSERT INTO public.tool_executions (
           execution_id, run_id, tool, arguments, result, outcome, idempotency_key, created_at
         )
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING *`,
        [
          entry.executionId,
          entry.runId,
          entry.tool,
          JSON.stringify(entry.arguments),
          JSON.stringify(entry.result),
          entry.outcome,
          entry.idempotencyKey,
          entry.at,
        ],
      )
      if (inserted.rows[0]) return mapExecution(inserted.rows[0])
      const existing = await client.query<ToolExecutionRow>(
        'SELECT * FROM public.tool_executions WHERE idempotency_key = $1',
        [entry.idempotencyKey],
      )
      return mapExecution(existing.rows[0]!)
    },
  }
}

export function createPgRunStore(pool: Pool): RunStore {
  return {
    async withTransaction<T>(fn: (tx: RunTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const result = await fn(createPgRunTx(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async claimNextRun({ leaseOwner, leaseDurationMs, nowIso }) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const picked = await client.query<RunRow>(
          `SELECT * FROM public.agent_runs
           WHERE workflow = 'ASSIGNMENT'
             AND attempts < max_attempts
             AND (
               (state IN ('PENDING', 'RETRY') AND next_attempt_at <= $1)
               OR (state = 'RUNNING' AND lease_expires_at <= $1)
             )
           ORDER BY started_at ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
          [nowIso],
        )
        const row = picked.rows[0]
        if (!row) {
          await client.query('COMMIT')
          return null
        }
        const expiresAt = new Date(Date.parse(nowIso) + leaseDurationMs).toISOString()
        const updated = await client.query<RunRow>(
          `UPDATE public.agent_runs
           SET state = 'RUNNING',
               attempts = attempts + 1,
               lease_owner = $2,
               lease_expires_at = $3,
               updated_at = $1
           WHERE run_id = $4
           RETURNING *`,
          [nowIso, leaseOwner, expiresAt, row.run_id],
        )
        await client.query('COMMIT')
        return mapRun(updated.rows[0]!)
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async reapExhaustedRuns(nowIso) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const picked = await client.query<RunRow>(
          `SELECT * FROM public.agent_runs
           WHERE workflow = 'ASSIGNMENT'
             AND state = 'RUNNING'
             AND attempts >= max_attempts
             AND lease_expires_at <= $1
           ORDER BY lease_expires_at ASC
           LIMIT 20
           FOR UPDATE SKIP LOCKED`,
          [nowIso],
        )
        const tx = createPgRunTx(client)
        const reaped: StoredAgentRun[] = []
        for (const row of picked.rows) {
          const updated = await tx.updateRun(row.run_id, {
            state: 'FAILED',
            leaseOwner: null,
            leaseExpiresAt: null,
            lastErrorCode: 'LEASE_EXHAUSTED',
            finishedAt: nowIso,
            updatedAt: nowIso,
          })
          await tx.appendRunEvent({
            eventId: leaseExhaustedEventId(row.run_id),
            runId: row.run_id,
            step: 'EXECUTION',
            state: 'FAILED',
            reason: 'FAILED_ACTION',
            metadata: { errorCode: 'LEASE_EXHAUSTED', attempts: row.attempts },
            at: nowIso,
          })
          if (updated) reaped.push(updated)
        }
        await client.query('COMMIT')
        return reaped
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async getRun(runId) {
      const res = await pool.query<RunRow>(
        'SELECT * FROM public.agent_runs WHERE run_id = $1',
        [runId],
      )
      return res.rows[0] ? mapRun(res.rows[0]) : null
    },

    async listRuns({ cursor, limit }) {
      const params: unknown[] = []
      let whereSql = ''
      if (cursor) {
        params.push(cursor.at, cursor.id)
        whereSql = 'WHERE (started_at, run_id) < ($1::timestamptz, $2::uuid)'
      }
      params.push(limit + 1)
      const res = await pool.query<RunRow>(
        `SELECT * FROM public.agent_runs
         ${whereSql}
         ORDER BY started_at DESC, run_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows
      const items = slice.map(mapRun)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last
          ? Buffer.from(JSON.stringify({ at: last.startedAt, id: last.runId }), 'utf8').toString('base64url')
          : null,
      }
    },

    async listRunsByDepartment({ departmentId, cursor, limit }) {
      const params: unknown[] = [departmentId]
      let cursorSql = ''
      if (cursor) {
        params.push(cursor.at, cursor.id)
        cursorSql = 'AND (r.started_at, r.run_id) < ($2::timestamptz, $3::uuid)'
      }
      params.push(limit + 1)
      const res = await pool.query<RunRow>(
        `SELECT r.*
         FROM public.agent_runs r
         INNER JOIN public.grievances g ON g.grievance_id = r.grievance_id
         WHERE g.department_id = $1
           AND g.identity_hiding = false
           ${cursorSql}
         ORDER BY r.started_at DESC, r.run_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows
      const items = slice.map(mapRun)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last
          ? Buffer.from(JSON.stringify({ at: last.startedAt, id: last.runId }), 'utf8').toString('base64url')
          : null,
      }
    },

    async listRunEvents(runId) {
      const res = await pool.query<RunEventRow>(
        'SELECT * FROM public.agent_run_events WHERE run_id = $1 ORDER BY sequence ASC',
        [runId],
      )
      return res.rows.map(mapEvent)
    },

    async listToolExecutions(runId) {
      const res = await pool.query<ToolExecutionRow>(
        'SELECT * FROM public.tool_executions WHERE run_id = $1 ORDER BY created_at ASC',
        [runId],
      )
      return res.rows.map(mapExecution)
    },
  }
}
