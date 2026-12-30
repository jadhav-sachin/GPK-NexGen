import type { Pool } from 'pg'
import { slaRiskFactors } from '@nivaran/contracts'
import type { GrievancePriority, GrievanceStatus } from '../grievances/index.js'
import { normalizeBroadLocation } from '../incidents/index.js'
import { encodeTimeCursor, sanitizeAuditSummary, type PolicySnapshot } from '../policy/index.js'
import {
  ACTIVE_SLA_STATUSES,
  ESTIMATE_LABEL,
  type HistoricalCompletionSample,
  type ListAlertsFilter,
  type MonitoredGrievance,
  type SlaEscalationWorkOrder,
  type SlaIdempotencyRecord,
  type SlaStore,
  type SlaTx,
  type StoredSlaAlert,
} from './types.js'

type AlertDbRow = {
  alert_id: string
  grievance_id: string
  kind: StoredSlaAlert['kind']
  status: StoredSlaAlert['status']
  severity: GrievancePriority
  heuristic_score: number | null
  estimate_label: typeof ESTIMATE_LABEL
  risk_factors: unknown
  dedupe_key: string
  escalation_work_order_id: string | null
  escalation_status: StoredSlaAlert['escalationStatus']
  acknowledged_at: Date | string | null
  acknowledged_by: string | null
  version: number
  created_at: Date | string
  updated_at: Date | string
  reference: string
  citizen_id: string
  department_id: string | null
  identity_hiding: boolean
}

type MonitoredGrievanceRow = {
  grievance_id: string
  reference: string
  citizen_id: string
  category_id: string | null
  department_id: string | null
  broad_location: string | null
  priority: GrievancePriority
  status: GrievanceStatus
  identity_hiding: boolean
  sensitive: boolean
  policy_version: string | null
  policy_snapshot: PolicySnapshot | null
  due_at: Date | string | null
  reopened_at: Date | string | null
  submitted_at: Date | string
  updated_at: Date | string
  version: number
}

type WorkOrderDbRow = {
  work_order_id: string
  grievance_id: string
  status: SlaEscalationWorkOrder['status']
  receipt_id: string | null
  receipt_outcome: string | null
  receipt_at: Date | string | null
  idempotency_key: string
  dispatch_channel: string
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function isoOrNull(v: Date | string | null | undefined): string | null {
  return v ? iso(v) : null
}

function mapAlert(row: AlertDbRow): StoredSlaAlert {
  return {
    alertId: row.alert_id,
    grievanceId: row.grievance_id,
    kind: row.kind,
    status: row.status,
    severity: row.severity,
    heuristicScore: row.heuristic_score === null ? null : Number(row.heuristic_score),
    estimateLabel: ESTIMATE_LABEL,
    riskFactors: slaRiskFactors.parse(row.risk_factors),
    dedupeKey: row.dedupe_key,
    escalationWorkOrderId: row.escalation_work_order_id,
    escalationStatus: row.escalation_status,
    acknowledgedAt: isoOrNull(row.acknowledged_at),
    acknowledgedBy: row.acknowledged_by,
    version: Number(row.version),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    reference: row.reference,
    citizenId: row.citizen_id,
    departmentId: row.department_id,
    identityHiding: Boolean(row.identity_hiding),
  }
}

function mapMonitoredGrievance(row: MonitoredGrievanceRow): MonitoredGrievance {
  return {
    grievanceId: row.grievance_id,
    reference: row.reference,
    citizenId: row.citizen_id,
    categoryId: row.category_id,
    departmentId: row.department_id,
    broadLocation: row.broad_location,
    priority: row.priority,
    status: row.status,
    identityHiding: Boolean(row.identity_hiding),
    sensitive: Boolean(row.sensitive),
    policyVersion: row.policy_version,
    policySnapshot: row.policy_snapshot,
    dueAt: isoOrNull(row.due_at),
    reopenedAt: isoOrNull(row.reopened_at),
    submittedAt: iso(row.submitted_at),
    updatedAt: iso(row.updated_at),
    version: Number(row.version),
  }
}

function mapWorkOrder(row: WorkOrderDbRow): SlaEscalationWorkOrder {
  return {
    workOrderId: row.work_order_id,
    grievanceId: row.grievance_id,
    status: row.status,
    receiptId: row.receipt_id,
    receiptOutcome: row.receipt_outcome,
    receiptAt: isoOrNull(row.receipt_at),
    idempotencyKey: row.idempotency_key,
    dispatchChannel: row.dispatch_channel,
  }
}

const ALERT_SELECT = `
  SELECT a.alert_id, a.grievance_id, a.kind, a.status, a.severity, a.heuristic_score,
         a.estimate_label, a.risk_factors, a.dedupe_key, a.escalation_work_order_id,
         a.escalation_status, a.acknowledged_at, a.acknowledged_by, a.version,
         a.created_at, a.updated_at,
         g.reference, g.citizen_id, g.department_id, g.identity_hiding
  FROM public.sla_alerts a
  JOIN public.grievances g ON g.grievance_id = a.grievance_id`

const GRIEVANCE_SELECT = `
  SELECT grievance_id, reference, citizen_id, category_id, department_id,
         broad_location, priority, status, identity_hiding, sensitive,
         policy_version, policy_snapshot, due_at, reopened_at,
         submitted_at, updated_at, version
  FROM public.grievances`

export function createPgSlaStore(pool: Pool): SlaStore {
  return {
    async withTransaction<T>(fn: (tx: SlaTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const tx: SlaTx = {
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
            } satisfies SlaIdempotencyRecord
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

          async getAlertForUpdate(alertId) {
            const res = await client.query<AlertDbRow>(
              `${ALERT_SELECT} WHERE a.alert_id = $1 FOR UPDATE OF a`,
              [alertId],
            )
            const row = res.rows[0]
            return row ? mapAlert(row) : null
          },

          async getAlertByDedupeKeyForUpdate(dedupeKey) {
            const res = await client.query<AlertDbRow>(
              `${ALERT_SELECT} WHERE a.dedupe_key = $1 FOR UPDATE OF a`,
              [dedupeKey],
            )
            const row = res.rows[0]
            return row ? mapAlert(row) : null
          },

          async insertAlertIfNew(record) {
            const inserted = await client.query<{ alert_id: string }>(
              `INSERT INTO public.sla_alerts (
                 alert_id, grievance_id, kind, status, severity, heuristic_score,
                 estimate_label, risk_factors, dedupe_key, escalation_work_order_id,
                 escalation_status, acknowledged_at, acknowledged_by, version, created_at, updated_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, NULL, $10, NULL, NULL, 1, $11, $11)
               ON CONFLICT (dedupe_key) DO NOTHING
               RETURNING alert_id`,
              [
                record.alertId,
                record.grievanceId,
                record.kind,
                record.status,
                record.severity,
                record.heuristicScore,
                ESTIMATE_LABEL,
                JSON.stringify(record.riskFactors),
                record.dedupeKey,
                record.escalationStatus,
                record.at,
              ],
            )
            const created = inserted.rows.length > 0
            const loaded = await client.query<AlertDbRow>(
              `${ALERT_SELECT} WHERE a.dedupe_key = $1`,
              [record.dedupeKey],
            )
            return {
              created,
              alert: mapAlert(loaded.rows[0]!),
            }
          },

          async updateAlertEscalation({ alertId, escalationWorkOrderId, escalationStatus, receiptId, at }) {
            const res = await client.query<{ alert_id: string }>(
              `UPDATE public.sla_alerts
               SET escalation_work_order_id = COALESCE($2, escalation_work_order_id),
                   escalation_status = $3,
                   risk_factors = CASE
                     WHEN $4::text IS NOT NULL THEN jsonb_set(risk_factors, '{escalationReceiptId}', to_jsonb($4::text), true)
                     ELSE risk_factors
                   END,
                   version = version + 1,
                   updated_at = $5
               WHERE alert_id = $1
               RETURNING alert_id`,
              [alertId, escalationWorkOrderId, escalationStatus, receiptId, at],
            )
            if (res.rows.length === 0) return null
            const loaded = await client.query<AlertDbRow>(`${ALERT_SELECT} WHERE a.alert_id = $1`, [alertId])
            return loaded.rows[0] ? mapAlert(loaded.rows[0]) : null
          },

          async acknowledgeAlertVersioned({ alertId, expectedVersion, acknowledgedBy, acknowledgedAt }) {
            const res = await client.query<{ alert_id: string }>(
              `UPDATE public.sla_alerts
               SET status = 'ACKNOWLEDGED',
                   acknowledged_at = $3,
                   acknowledged_by = $4,
                   version = version + 1,
                   updated_at = $3
               WHERE alert_id = $1 AND version = $2 AND status = 'OPEN'
               RETURNING alert_id`,
              [alertId, expectedVersion, acknowledgedAt, acknowledgedBy],
            )
            if (res.rows.length === 0) return null
            const loaded = await client.query<AlertDbRow>(`${ALERT_SELECT} WHERE a.alert_id = $1`, [alertId])
            return loaded.rows[0] ? mapAlert(loaded.rows[0]) : null
          },

          async getGrievanceForUpdate(grievanceId) {
            const res = await client.query<MonitoredGrievanceRow>(
              `${GRIEVANCE_SELECT} WHERE grievance_id = $1 FOR UPDATE`,
              [grievanceId],
            )
            const row = res.rows[0]
            return row ? mapMonitoredGrievance(row) : null
          },

          async updateGrievancePriorityVersioned({ grievanceId, expectedVersion, priority, updatedAt }) {
            const res = await client.query<MonitoredGrievanceRow>(
              `UPDATE public.grievances
               SET priority = $3,
                   version = version + 1,
                   updated_at = $4
               WHERE grievance_id = $1 AND version = $2
               RETURNING grievance_id, reference, citizen_id, category_id, department_id,
                         broad_location, priority, status, identity_hiding, sensitive,
                         policy_version, policy_snapshot, due_at, reopened_at,
                         submitted_at, updated_at, version`,
              [grievanceId, expectedVersion, priority, updatedAt],
            )
            const row = res.rows[0]
            return row ? mapMonitoredGrievance(row) : null
          },

          async getWorkOrderByIdempotencyKey(idempotencyKey) {
            const res = await client.query<WorkOrderDbRow>(
              `SELECT work_order_id, grievance_id, status, receipt_id, receipt_outcome,
                      receipt_at, idempotency_key, dispatch_channel
               FROM public.work_orders
               WHERE idempotency_key = $1`,
              [idempotencyKey],
            )
            const row = res.rows[0]
            return row ? mapWorkOrder(row) : null
          },

          async insertEscalationWorkOrder(params) {
            const inserted = await client.query<WorkOrderDbRow>(
              `INSERT INTO public.work_orders (
                 work_order_id, grievance_id, action, simulated, dispatch_channel,
                 status, receipt_id, receipt_outcome, receipt_at, idempotency_key, created_at, updated_at
               )
               VALUES ($1, $2, 'ESCALATION', true, $3, 'PENDING', NULL, NULL, NULL, $4, $5, $5)
               ON CONFLICT (idempotency_key) DO NOTHING
               RETURNING work_order_id, grievance_id, status, receipt_id, receipt_outcome,
                         receipt_at, idempotency_key, dispatch_channel`,
              [params.workOrderId, params.grievanceId, params.dispatchChannel, params.idempotencyKey, params.at],
            )
            if (inserted.rows[0]) return mapWorkOrder(inserted.rows[0])
            const loaded = await client.query<WorkOrderDbRow>(
              `SELECT work_order_id, grievance_id, status, receipt_id, receipt_outcome,
                      receipt_at, idempotency_key, dispatch_channel
               FROM public.work_orders
               WHERE idempotency_key = $1`,
              [params.idempotencyKey],
            )
            return mapWorkOrder(loaded.rows[0]!)
          },

          async updateEscalationWorkOrderStatus({ workOrderId, status, receipt, at }) {
            const res = await client.query<WorkOrderDbRow>(
              `UPDATE public.work_orders
               SET status = $2,
                   receipt_id = $3,
                   receipt_outcome = $4,
                   receipt_at = $5,
                   updated_at = $6
               WHERE work_order_id = $1 AND status = 'PENDING'
               RETURNING work_order_id, grievance_id, status, receipt_id, receipt_outcome,
                         receipt_at, idempotency_key, dispatch_channel`,
              [workOrderId, status, receipt?.receiptId ?? null, receipt?.outcome ?? null, receipt?.at ?? null, at],
            )
            const row = res.rows[0]
            return row ? mapWorkOrder(row) : null
          },

          async insertGrievanceEvent(event) {
            await client.query(
              `INSERT INTO public.grievance_events (
                 event_id, grievance_id, actor_kind, actor_id, previous_status, status, reason, created_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                event.eventId,
                event.grievanceId,
                event.actorKind,
                event.actorId,
                event.previous,
                event.status,
                event.reason,
                event.at,
              ],
            )
          },

          async insertNotificationIfNew(entry) {
            await client.query(
              `INSERT INTO public.notifications (
                 notification_id, citizen_id, grievance_id, event_id, key, channel,
                 resolution_version, dedupe_key, read_at, version, created_at
               )
               VALUES ($1, $2, $3, $4, $5, 'IN_APP', NULL, $6, NULL, 1, $7)
               ON CONFLICT (dedupe_key) DO NOTHING`,
              [
                entry.notificationId,
                entry.citizenId,
                entry.grievanceId,
                entry.eventId,
                entry.key,
                entry.dedupeKey,
                entry.createdAt,
              ],
            )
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

    // Session-level non-blocking advisory lock so overlapping scans across workers are skipped
    // without holding any DB transaction open during simulated dispatch.
    async withAdvisoryLock(lockKey, fn) {
      const client = await pool.connect()
      let acquired = false
      try {
        const res = await client.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1::bigint) AS acquired',
          [lockKey],
        )
        acquired = Boolean(res.rows[0]?.acquired)
        if (!acquired) return { acquired: false }
        const result = await fn()
        return { acquired: true, result }
      } finally {
        if (acquired) {
          await client.query('SELECT pg_advisory_unlock($1::bigint)', [lockKey]).catch(() => undefined)
        }
        client.release()
      }
    },

    async getMonitoredGrievance(grievanceId) {
      const res = await pool.query<MonitoredGrievanceRow>(
        `${GRIEVANCE_SELECT} WHERE grievance_id = $1`,
        [grievanceId],
      )
      const row = res.rows[0]
      return row ? mapMonitoredGrievance(row) : null
    },

    async listActiveMonitoredGrievances(limit) {
      const res = await pool.query<MonitoredGrievanceRow>(
        `${GRIEVANCE_SELECT}
         WHERE status = ANY($1::text[])
         ORDER BY due_at ASC NULLS LAST, submitted_at ASC, grievance_id ASC
         LIMIT $2`,
        [[...ACTIVE_SLA_STATUSES], limit],
      )
      return res.rows.map(mapMonitoredGrievance)
    },

    async listHistoricalCompletions(categoryId) {
      if (!categoryId) return []
      const res = await pool.query<{
        category_id: string
        department_id: string
        duration_hours: number
        sla_days: number
      }>(
        `SELECT category_id, department_id,
                EXTRACT(EPOCH FROM (resolution_date::timestamp - submission_date::timestamp)) / 3600.0 AS duration_hours,
                sla_days
         FROM nivaran_source.historical_grievances
         WHERE category_id = $1
           AND LOWER(status) IN ('resolved', 'closed')
           AND resolution_date IS NOT NULL
           AND resolution_date >= submission_date`,
        [categoryId],
      )
      return res.rows.map(r => ({
        categoryId: r.category_id,
        departmentId: r.department_id,
        durationHours: Number(r.duration_hours),
        slaDays: Number(r.sla_days),
      } satisfies HistoricalCompletionSample))
    },

    async countDistinctRecurringIncidents({ categoryId, broadLocation, sinceIso, untilIso }) {
      const normalized = normalizeBroadLocation(broadLocation)
      if (!normalized || !categoryId) return 0
      const res = await pool.query<{ count: number }>(
        `SELECT COUNT(DISTINCT incident_id)::int AS count
         FROM public.incidents
         WHERE kind = 'RECURRING_INCIDENT'
           AND status IN ('CANDIDATE', 'CONFIRMED')
           AND category_id = $1
           AND broad_location = $2
           AND created_at <= $4::timestamptz
           AND (created_at >= $3::timestamptz OR updated_at >= $3::timestamptz)`,
        [categoryId, normalized, sinceIso, untilIso],
      )
      return Number(res.rows[0]?.count ?? 0)
    },

    async getAlert(alertId) {
      const res = await pool.query<AlertDbRow>(
        `${ALERT_SELECT} WHERE a.alert_id = $1`,
        [alertId],
      )
      const row = res.rows[0]
      return row ? mapAlert(row) : null
    },

    async listAlerts(filter: ListAlertsFilter) {
      const params: unknown[] = []
      let whereSql = ''
      if (filter.cursor) {
        params.push(filter.cursor.at, filter.cursor.id)
        whereSql = `WHERE (a.created_at, a.alert_id) < ($1::timestamptz, $2::uuid)`
      }
      params.push(filter.limit + 1)
      const res = await pool.query<AlertDbRow>(
        `${ALERT_SELECT}
         ${whereSql}
         ORDER BY a.created_at DESC, a.alert_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > filter.limit
      const slice = hasMore ? res.rows.slice(0, filter.limit) : res.rows
      const items = slice.map(mapAlert)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.alertId) : null,
      }
    },
  }
}
