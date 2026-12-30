import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { SecurityEventRecord, SecuritySignal } from '@nivaran/contracts'
import { decodeTimeCursor, DomainError, encodeTimeCursor, sanitizeAuditSummary } from '../policy/index.js'

export type RecordSecurityEventInput = {
  readonly requestId: string
  readonly actor: SecurityEventRecord['actor']
  readonly action: string
  readonly tool?: string | null
  readonly outcome: SecurityEventRecord['outcome']
  readonly severity: SecurityEventRecord['severity']
  readonly signals: readonly SecuritySignal[]
  readonly sanitizedReason: string
  readonly policyVersion?: string | null
  readonly grievanceId?: string | null
  readonly createdAt?: string
}

export type SecurityEventListFilters = {
  readonly outcome?: SecurityEventRecord['outcome'] | undefined
  readonly severity?: SecurityEventRecord['severity'] | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

export interface SecurityEventStore {
  record(input: RecordSecurityEventInput): Promise<SecurityEventRecord>
  list(filters: SecurityEventListFilters): Promise<{
    items: SecurityEventRecord[]
    nextCursor: string | null
  }>
}

function normalizeUuid(value: string | null | undefined, fallback: string): string {
  if (value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    return value
  }
  return fallback
}

export function createInMemorySecurityEventStore(): SecurityEventStore {
  const events: SecurityEventRecord[] = []

  return {
    async record(input) {
      const entry: SecurityEventRecord = {
        eventId: randomUUID(),
        requestId: normalizeUuid(input.requestId, '00000000-0000-4000-8000-000000000000'),
        actor: input.actor,
        action: input.action.slice(0, 128) || 'unknown',
        tool: input.tool ? input.tool.slice(0, 128) : null,
        outcome: input.outcome,
        severity: input.severity,
        signals: [...input.signals],
        sanitizedReason: sanitizeAuditSummary(input.sanitizedReason, 320),
        policyVersion: input.policyVersion ? input.policyVersion.slice(0, 64) : null,
        grievanceId: input.grievanceId ? normalizeUuid(input.grievanceId, '') || null : null,
        createdAt: input.createdAt ?? new Date().toISOString(),
      }
      events.unshift(entry)
      // Cap in-memory buffer for safety.
      if (events.length > 5000) events.length = 5000
      return entry
    },

    async list(filters) {
      const decoded = filters.cursor ? decodeTimeCursor(filters.cursor) : null
      if (filters.cursor && !decoded) {
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }
      const filtered = events.filter(ev => {
        if (filters.outcome && ev.outcome !== filters.outcome) return false
        if (filters.severity && ev.severity !== filters.severity) return false
        if (decoded) {
          if (ev.createdAt > decoded.at) return false
          if (ev.createdAt === decoded.at && ev.eventId >= decoded.id) return false
        }
        return true
      })
      const hasMore = filtered.length > filters.limit
      const items = filtered.slice(0, filters.limit)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.eventId) : null,
      }
    },
  }
}

type SecurityEventRow = {
  event_id: string
  request_id: string
  actor: SecurityEventRecord['actor']
  action: string
  tool: string | null
  outcome: SecurityEventRecord['outcome']
  severity: SecurityEventRecord['severity']
  signals: SecuritySignal[]
  sanitized_reason: string
  policy_version: string | null
  grievance_id: string | null
  created_at: Date | string
}

function mapRow(row: SecurityEventRow): SecurityEventRecord {
  return {
    eventId: row.event_id,
    requestId: row.request_id,
    actor: row.actor,
    action: row.action,
    tool: row.tool,
    outcome: row.outcome,
    severity: row.severity,
    signals: Array.isArray(row.signals) ? row.signals : [],
    sanitizedReason: row.sanitized_reason,
    policyVersion: row.policy_version,
    grievanceId: row.grievance_id,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  }
}

export function createPgSecurityEventStore(pool: Pool): SecurityEventStore {
  return {
    async record(input) {
      const eventId = randomUUID()
      const requestId = normalizeUuid(input.requestId, '00000000-0000-4000-8000-000000000000')
      const grievanceId = input.grievanceId ? normalizeUuid(input.grievanceId, '') || null : null
      const createdAt = input.createdAt ?? new Date().toISOString()
      const sanitizedReason = sanitizeAuditSummary(input.sanitizedReason, 320)
      const result = await pool.query<SecurityEventRow>(
        `INSERT INTO public.security_events (
           event_id, request_id, actor, action, tool, outcome, severity,
           signals, sanitized_reason, policy_version, grievance_id, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)
         RETURNING event_id, request_id, actor, action, tool, outcome, severity,
                   signals, sanitized_reason, policy_version, grievance_id, created_at`,
        [
          eventId,
          requestId,
          input.actor,
          input.action.slice(0, 128) || 'unknown',
          input.tool ? input.tool.slice(0, 128) : null,
          input.outcome,
          input.severity,
          JSON.stringify(input.signals),
          sanitizedReason,
          input.policyVersion ? input.policyVersion.slice(0, 64) : null,
          grievanceId,
          createdAt,
        ],
      )
      return mapRow(result.rows[0]!)
    },

    async list(filters) {
      const decoded = filters.cursor ? decodeTimeCursor(filters.cursor) : null
      if (filters.cursor && !decoded) {
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }
      const conditions: string[] = []
      const params: unknown[] = []
      if (filters.outcome) {
        params.push(filters.outcome)
        conditions.push(`outcome = $${params.length}`)
      }
      if (filters.severity) {
        params.push(filters.severity)
        conditions.push(`severity = $${params.length}`)
      }
      if (decoded) {
        params.push(decoded.at, decoded.id)
        conditions.push(`(created_at, event_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
      }
      params.push(filters.limit + 1)
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const result = await pool.query<SecurityEventRow>(
        `SELECT event_id, request_id, actor, action, tool, outcome, severity,
                signals, sanitized_reason, policy_version, grievance_id, created_at
         FROM public.security_events
         ${whereClause}
         ORDER BY created_at DESC, event_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = result.rows.length > filters.limit
      const rows = hasMore ? result.rows.slice(0, filters.limit) : result.rows
      const items = rows.map(mapRow)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.eventId) : null,
      }
    },
  }
}
