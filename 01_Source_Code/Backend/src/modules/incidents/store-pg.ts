import type { Pool, PoolClient } from 'pg'
import { memberEvidence } from '@nivaran/contracts'
import type { GrievanceStatus } from '../grievances/index.js'
import { toPgVectorLiteral } from '../history/index.js'
import { DomainError, encodeTimeCursor, sanitizeAuditSummary } from '../policy/index.js'
import type {
  IncidentIdempotencyRecord,
  IncidentStore,
  IncidentTx,
  OperationalGrievance,
  StoredIncident,
  StoredIncidentMember,
  StoredIncidentWithMembers,
} from './types.js'

type IncidentDbRow = {
  incident_id: string
  kind: StoredIncident['kind']
  status: StoredIncident['status']
  category_id: string | null
  department_id: string | null
  broad_location: string
  display_location: string
  evidence_summary: string
  window_days: number
  version: number
  created_at: Date | string
  updated_at: Date | string
}

type IncidentMemberDbRow = {
  incident_id: string
  grievance_id: string
  state: StoredIncidentMember['state']
  relation: StoredIncidentMember['relation']
  score: number | null
  evidence: unknown
  reviewer_id: string | null
  decision_reason: string | null
  reviewed_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
  reference: string
  citizen_id: string
  department_id: string | null
  grievance_status: GrievanceStatus
  identity_hiding: boolean
  submitted_at: Date | string
}

type GrievanceDbRow = {
  grievance_id: string
  reference: string
  citizen_id: string
  category_id: string | null
  department_id: string | null
  broad_location: string | null
  description: string
  status: GrievanceStatus
  identity_hiding: boolean
  submitted_at: Date | string
  emb_model?: string | null
  emb_dims?: number | null
  emb_text?: string | null
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function parseVectorText(raw: string | null | undefined): number[] | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return null
  const parts = inner.split(',')
  const nums: number[] = []
  for (const p of parts) {
    const n = Number(p)
    if (!Number.isFinite(n)) return null
    nums.push(n)
  }
  return nums
}

function mapIncident(row: IncidentDbRow): StoredIncident {
  return {
    incidentId: row.incident_id,
    kind: row.kind,
    status: row.status,
    categoryId: row.category_id,
    departmentId: row.department_id,
    broadLocation: row.broad_location,
    displayLocation: row.display_location,
    evidenceSummary: row.evidence_summary,
    windowDays: Number(row.window_days),
    version: Number(row.version),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

function mapMember(row: IncidentMemberDbRow): StoredIncidentMember {
  return {
    incidentId: row.incident_id,
    grievanceId: row.grievance_id,
    state: row.state,
    relation: row.relation,
    score: row.score === null ? null : Number(row.score),
    evidence: memberEvidence.parse(row.evidence),
    reviewerId: row.reviewer_id,
    decisionReason: row.decision_reason,
    reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    reference: row.reference,
    citizenId: row.citizen_id,
    departmentId: row.department_id,
    grievanceStatus: row.grievance_status,
    identityHiding: Boolean(row.identity_hiding),
    submittedAt: iso(row.submitted_at),
  }
}

function mapOperationalGrievance(row: GrievanceDbRow): OperationalGrievance {
  const values = parseVectorText(row.emb_text)
  const embedding =
    row.emb_model && row.emb_dims && values && values.length === Number(row.emb_dims)
      ? {
          model: row.emb_model,
          dimensions: Number(row.emb_dims),
          values,
        }
      : null
  return {
    grievanceId: row.grievance_id,
    reference: row.reference,
    citizenId: row.citizen_id,
    categoryId: row.category_id,
    departmentId: row.department_id,
    broadLocation: row.broad_location,
    description: row.description,
    status: row.status,
    identityHiding: Boolean(row.identity_hiding),
    submittedAt: iso(row.submitted_at),
    embedding,
  }
}

async function loadMembers(
  client: Pick<Pool | PoolClient, 'query'>,
  incidentIds: readonly string[],
): Promise<Map<string, StoredIncidentMember[]>> {
  const map = new Map<string, StoredIncidentMember[]>()
  if (incidentIds.length === 0) return map
  const res = await client.query<IncidentMemberDbRow>(
    `SELECT m.incident_id, m.grievance_id, m.state, m.relation, m.score, m.evidence,
            m.reviewer_id, m.decision_reason, m.reviewed_at, m.created_at, m.updated_at,
            g.reference, g.citizen_id, g.department_id, g.status AS grievance_status,
            g.identity_hiding, g.submitted_at
     FROM public.incident_members m
     JOIN public.grievances g ON g.grievance_id = m.grievance_id
     WHERE m.incident_id = ANY($1::uuid[])
     ORDER BY m.incident_id ASC, m.grievance_id ASC`,
    [incidentIds],
  )
  for (const row of res.rows) {
    const list = map.get(row.incident_id) ?? []
    list.push(mapMember(row))
    map.set(row.incident_id, list)
  }
  return map
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '23505')
}

export function createPgIncidentStore(pool: Pool): IncidentStore {
  return {
    async withTransaction<T>(fn: (tx: IncidentTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const tx: IncidentTx = {
          async getIdempotency(scope, callerId, key) {
            const res = await client.query<{
              scope: string
              caller_id: string
              idempotency_key: string
              request_hash: string
              status_code: number
              response_body: unknown
            }>(
              `SELECT scope, caller_id, idempotency_key, request_hash, status_code, response_body
               FROM public.operation_idempotency
               WHERE scope = $1 AND caller_id = $2 AND idempotency_key = $3`,
              [scope, callerId, key],
            )
            const row = res.rows[0]
            if (!row) return null
            return {
              scope: row.scope,
              callerId: row.caller_id,
              idempotencyKey: row.idempotency_key,
              requestHash: row.request_hash,
              statusCode: Number(row.status_code),
              responseBody: row.response_body,
            } satisfies IncidentIdempotencyRecord
          },

          async saveIdempotency(record) {
            await client.query(
              `INSERT INTO public.operation_idempotency (
                 scope, caller_id, idempotency_key, request_hash, status_code, response_body
               )
               VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
              [
                record.scope,
                record.callerId,
                record.idempotencyKey,
                record.requestHash,
                record.statusCode,
                JSON.stringify(record.responseBody),
              ],
            )
          },

          async getIncidentForUpdate(incidentId) {
            const res = await client.query<IncidentDbRow>(
              `SELECT incident_id, kind, status, category_id, department_id,
                      broad_location, display_location, evidence_summary, window_days,
                      version, created_at, updated_at
               FROM public.incidents
               WHERE incident_id = $1
               FOR UPDATE`,
              [incidentId],
            )
            const row = res.rows[0]
            if (!row) return null
            const memberMap = await loadMembers(client, [row.incident_id])
            return {
              ...mapIncident(row),
              members: memberMap.get(row.incident_id) ?? [],
            }
          },

          async findMatchingIncidentForUpdate({ categoryId, broadLocation, kind }) {
            const res = await client.query<IncidentDbRow>(
              `SELECT incident_id, kind, status, category_id, department_id,
                      broad_location, display_location, evidence_summary, window_days,
                      version, created_at, updated_at
               FROM public.incidents
               WHERE category_id IS NOT DISTINCT FROM $1
                 AND broad_location = $2
                 AND kind = $3
                 AND status IN ('CANDIDATE', 'CONFIRMED')
               ORDER BY updated_at DESC, incident_id DESC
               LIMIT 1
               FOR UPDATE`,
              [categoryId, broadLocation, kind],
            )
            const row = res.rows[0]
            if (!row) return null
            const memberMap = await loadMembers(client, [row.incident_id])
            return {
              ...mapIncident(row),
              members: memberMap.get(row.incident_id) ?? [],
            }
          },

          async insertIncident(record) {
            const res = await client.query<IncidentDbRow>(
              `INSERT INTO public.incidents (
                 incident_id, kind, status, category_id, department_id,
                 broad_location, display_location, evidence_summary, window_days,
                 version, created_at, updated_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
               RETURNING incident_id, kind, status, category_id, department_id,
                         broad_location, display_location, evidence_summary, window_days,
                         version, created_at, updated_at`,
              [
                record.incidentId,
                record.kind,
                record.status,
                record.categoryId,
                record.departmentId,
                record.broadLocation,
                record.displayLocation,
                record.evidenceSummary,
                record.windowDays,
                record.version,
                record.createdAt,
                record.updatedAt,
              ],
            )
            return mapIncident(res.rows[0]!)
          },

          async updateIncidentVersioned(incidentId, expectedVersion, patch) {
            const res = await client.query<IncidentDbRow>(
              `UPDATE public.incidents
               SET status = COALESCE($3, status),
                   evidence_summary = COALESCE($4, evidence_summary),
                   window_days = COALESCE($5, window_days),
                   version = version + 1,
                   updated_at = $6
               WHERE incident_id = $1 AND version = $2
               RETURNING incident_id, kind, status, category_id, department_id,
                         broad_location, display_location, evidence_summary, window_days,
                         version, created_at, updated_at`,
              [
                incidentId,
                expectedVersion,
                patch.status ?? null,
                patch.evidenceSummary ?? null,
                patch.windowDays ?? null,
                patch.updatedAt,
              ],
            )
            const row = res.rows[0]
            return row ? mapIncident(row) : null
          },

          async insertMember(record) {
            await client.query(
              `INSERT INTO public.incident_members (
                 incident_id, grievance_id, state, relation, score, evidence,
                 reviewer_id, decision_reason, reviewed_at, created_at, updated_at
               )
               VALUES ($1, $2, $3, $4, $5, $6::jsonb, NULL, NULL, NULL, $7, $7)
               ON CONFLICT (incident_id, grievance_id) DO NOTHING`,
              [
                record.incidentId,
                record.grievanceId,
                record.state,
                record.relation,
                record.score,
                JSON.stringify(record.evidence),
                record.at,
              ],
            )
          },

          async updateMemberDecision({ incidentId, grievanceId, state, reviewerId, decisionReason, reviewedAt }) {
            try {
              const res = await client.query(
                `UPDATE public.incident_members
                 SET state = $3,
                     reviewer_id = $4,
                     decision_reason = $5,
                     reviewed_at = $6,
                     updated_at = $6
                 WHERE incident_id = $1 AND grievance_id = $2`,
                [incidentId, grievanceId, state, reviewerId, decisionReason, reviewedAt],
              )
              return (res.rowCount ?? 0) === 1
            } catch (error) {
              if (isUniqueViolation(error)) {
                throw new DomainError('CONFLICT', 'Grievance is already confirmed in another incident group')
              }
              throw error
            }
          },

          async hasConfirmedMembershipElsewhere(grievanceId, excludeIncidentId) {
            const res = await client.query(
              `SELECT 1 FROM public.incident_members
               WHERE grievance_id = $1 AND incident_id <> $2 AND state = 'CONFIRMED'
               LIMIT 1`,
              [grievanceId, excludeIncidentId],
            )
            return res.rows.length > 0
          },

          async hasRejectedPair(grievanceIdA, grievanceIdB) {
            const res = await client.query(
              `SELECT 1
               FROM public.incident_members a
               JOIN public.incident_members b ON b.incident_id = a.incident_id
               WHERE a.grievance_id = $1
                 AND b.grievance_id = $2
                 AND (a.state = 'REJECTED' OR b.state = 'REJECTED')
               LIMIT 1`,
              [grievanceIdA, grievanceIdB],
            )
            return res.rows.length > 0
          },

          async insertAuditLog(entry) {
            await client.query(
              `INSERT INTO public.audit_logs (
                 event_id, request_id, run_id, target_id, actor, actor_id,
                 action, model, tool, confidence, policy_version, reason,
                 decision_summary, outcome, created_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
              [
                entry.eventId,
                entry.requestId,
                entry.runId,
                entry.targetId,
                entry.actor,
                entry.actorId,
                entry.action,
                entry.model,
                entry.tool,
                entry.confidence,
                entry.policyVersion,
                entry.reason,
                sanitizeAuditSummary(entry.decisionSummary),
                entry.outcome,
                entry.at,
              ],
            )
          },
        }
        const result = await fn(tx)
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async getOperationalGrievance(grievanceId, model) {
      const res = await pool.query<GrievanceDbRow>(
        `SELECT g.grievance_id, g.reference, g.citizen_id, g.category_id, g.department_id,
                g.broad_location, g.description, g.status, g.identity_hiding, g.submitted_at,
                e.model AS emb_model, e.dimensions AS emb_dims, e.embedding::text AS emb_text
         FROM public.grievances g
         LEFT JOIN public.grievance_embeddings e
           ON e.grievance_id = g.grievance_id AND e.model = $2
         WHERE g.grievance_id = $1`,
        [grievanceId, model ?? null],
      )
      const row = res.rows[0]
      return row ? mapOperationalGrievance(row) : null
    },

    async listPeerGrievances({ excludeGrievanceId, sinceIso, untilIso, categoryId, model, limit }) {
      const params: unknown[] = [excludeGrievanceId, sinceIso, untilIso, model ?? null]
      let categorySql = ''
      if (categoryId) {
        params.push(categoryId)
        categorySql = `AND g.category_id = $${params.length}`
      }
      params.push(limit)
      const res = await pool.query<GrievanceDbRow>(
        `SELECT g.grievance_id, g.reference, g.citizen_id, g.category_id, g.department_id,
                g.broad_location, g.description, g.status, g.identity_hiding, g.submitted_at,
                e.model AS emb_model, e.dimensions AS emb_dims, e.embedding::text AS emb_text
         FROM public.grievances g
         LEFT JOIN public.grievance_embeddings e
           ON e.grievance_id = g.grievance_id AND e.model = $4
         WHERE g.grievance_id <> $1
           AND g.submitted_at >= $2
           AND g.submitted_at <= $3
           ${categorySql}
         ORDER BY g.submitted_at DESC, g.grievance_id ASC
         LIMIT $${params.length}`,
        params,
      )
      return res.rows.map(mapOperationalGrievance)
    },

    async upsertGrievanceEmbedding(record) {
      const literal = toPgVectorLiteral(record.embedding, record.dimensions)
      await pool.query(
        `INSERT INTO public.grievance_embeddings (
           grievance_id, model, dimensions, embedding_version, content_hash, embedding, indexed_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::vector, $7)
         ON CONFLICT (grievance_id, model) DO UPDATE
           SET dimensions = EXCLUDED.dimensions,
               embedding_version = EXCLUDED.embedding_version,
               content_hash = EXCLUDED.content_hash,
               embedding = EXCLUDED.embedding,
               indexed_at = EXCLUDED.indexed_at`,
        [
          record.grievanceId,
          record.model,
          record.dimensions,
          record.embeddingVersion,
          record.contentHash,
          literal,
          record.indexedAt,
        ],
      )
    },

    async getIncident(incidentId) {
      const res = await pool.query<IncidentDbRow>(
        `SELECT incident_id, kind, status, category_id, department_id,
                broad_location, display_location, evidence_summary, window_days,
                version, created_at, updated_at
         FROM public.incidents
         WHERE incident_id = $1`,
        [incidentId],
      )
      const row = res.rows[0]
      if (!row) return null
      const memberMap = await loadMembers(pool, [row.incident_id])
      return {
        ...mapIncident(row),
        members: memberMap.get(row.incident_id) ?? [],
      }
    },

    async listIncidents({ cursor, limit }) {
      const params: unknown[] = []
      let whereSql = ''
      if (cursor) {
        params.push(cursor.at, cursor.id)
        whereSql = `WHERE (updated_at, incident_id) < ($1::timestamptz, $2::uuid)`
      }
      params.push(limit + 1)
      const res = await pool.query<IncidentDbRow>(
        `SELECT incident_id, kind, status, category_id, department_id,
                broad_location, display_location, evidence_summary, window_days,
                version, created_at, updated_at
         FROM public.incidents
         ${whereSql}
         ORDER BY updated_at DESC, incident_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows
      const memberMap = await loadMembers(pool, slice.map(r => r.incident_id))
      const items: StoredIncidentWithMembers[] = slice.map(row => ({
        ...mapIncident(row),
        members: memberMap.get(row.incident_id) ?? [],
      }))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.updatedAt, last.incidentId) : null,
      }
    },
  }
}
