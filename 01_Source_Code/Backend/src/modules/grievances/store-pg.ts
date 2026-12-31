import type { Pool, PoolClient } from 'pg'
import {
  encodeTimeCursor,
  mapCategoryRow,
  mapDepartmentDetailRow,
  sanitizeAuditSummary,
  type CategoryRow,
  type DepartmentRow,
  type PolicySnapshot,
  type ReviewReason,
} from '../policy/index.js'
import { resolveDisplaySummary } from './service.js'
import type {
  AuditEventDto,
  AuditListFilters,
  CreateGrievanceRecord,
  GrievanceEventDto,
  GrievanceListFilters,
  GrievancePriority,
  GrievanceStatus,
  GrievanceStore,
  GrievanceTx,
  IdempotencyRecord,
  NotificationKey,
  ReviewDto,
  ReviewListFilters,
  StoredGrievance,
  StoredNotification,
  StoredResolution,
  StoredReview,
  StoredWorkOrder,
  UpdateGrievancePatch,
} from './types.js'

type GrievanceRow = {
  grievance_id: string
  reference: string
  citizen_id: string
  category_id: string | null
  department_id: string | null
  assignee: string | null
  broad_location: string | null
  description: string
  summary: string | null
  sentiment: string | null
  confidence: number | null
  priority: GrievancePriority
  policy_version: string | null
  policy_snapshot: PolicySnapshot | null
  sensitive: boolean
  identity_hiding: boolean
  status: GrievanceStatus
  due_at: Date | string | null
  reopened_at: Date | string | null
  current_resolution_version: number | null
  resolution_text?: string | null
  resolution_evidence?: string | null
  receipt_id?: string | null
  version: number
  submitted_at: Date | string
  updated_at: Date | string
  contact_name?: string | null
  contact_channel?: string | null
  exact_location?: string | null
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function isoOrNull(v: Date | string | null | undefined): string | null {
  return v ? iso(v) : null
}

function mapGrievance(row: GrievanceRow, includeIdentity: boolean): StoredGrievance {
  const base: StoredGrievance = {
    grievanceId: row.grievance_id,
    reference: row.reference,
    citizenId: row.citizen_id,
    categoryId: row.category_id,
    departmentId: row.department_id,
    assignee: row.assignee,
    broadLocation: row.broad_location,
    description: row.description,
    summary: row.summary,
    sentiment: row.sentiment,
    confidence: row.confidence,
    priority: row.priority,
    policyVersion: row.policy_version,
    policySnapshot: row.policy_snapshot,
    sensitive: Boolean(row.sensitive),
    identityHiding: Boolean(row.identity_hiding),
    status: row.status,
    dueAt: isoOrNull(row.due_at),
    reopenedAt: isoOrNull(row.reopened_at),
    currentResolutionVersion: row.current_resolution_version,
    resolutionText: row.resolution_text ?? null,
    resolutionEvidence: row.resolution_evidence ?? null,
    receiptId: row.receipt_id ?? null,
    version: row.version,
    submittedAt: iso(row.submitted_at),
    updatedAt: iso(row.updated_at),
  }
  if (!includeIdentity || (row.contact_name === undefined && row.contact_channel === undefined && row.exact_location === undefined)) {
    return base
  }
  return {
    ...base,
    identity: {
      contactName: row.contact_name ?? null,
      contactChannel: row.contact_channel ?? null,
      exactLocation: row.exact_location ?? null,
    },
  }
}

function mapWorkOrder(row: {
  work_order_id: string
  grievance_id: string
  action: StoredWorkOrder['action']
  status: StoredWorkOrder['status']
  receipt_id: string | null
  receipt_outcome: string | null
  receipt_at: Date | string | null
  dispatch_channel: string
  idempotency_key: string
}): StoredWorkOrder {
  return {
    workOrderId: row.work_order_id,
    grievanceId: row.grievance_id,
    action: row.action,
    simulated: true,
    status: row.status,
    receipt: row.receipt_id && row.receipt_outcome && row.receipt_at
      ? { receiptId: row.receipt_id, outcome: row.receipt_outcome, at: iso(row.receipt_at) }
      : null,
    dispatchChannel: row.dispatch_channel,
    idempotencyKey: row.idempotency_key,
  }
}

function mapNotification(row: {
  notification_id: string
  citizen_id: string
  grievance_id: string
  event_id: string
  key: NotificationKey
  resolution_version: number | null
  dedupe_key: string
  read_at: Date | string | null
  version: number
  created_at: Date | string
}): StoredNotification {
  return {
    notificationId: row.notification_id,
    eventId: row.event_id,
    key: row.key,
    channel: 'IN_APP',
    parameters: {
      grievanceId: row.grievance_id,
      ...(row.resolution_version !== null ? { resolutionVersion: row.resolution_version } : {}),
    },
    createdAt: iso(row.created_at),
    readAt: isoOrNull(row.read_at),
    version: row.version,
    citizenId: row.citizen_id,
    grievanceId: row.grievance_id,
    dedupeKey: row.dedupe_key,
  }
}

const GRIEVANCE_SELECT = `
  SELECT g.*, r.resolution_text, r.evidence AS resolution_evidence, r.receipt_id
  FROM public.grievances g
  LEFT JOIN public.grievance_resolutions r
    ON r.grievance_id = g.grievance_id
   AND r.resolution_version = g.current_resolution_version`

export function createPgGrievanceTx(client: PoolClient): GrievanceTx {
  return {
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
      const record: IdempotencyRecord = {
        scope: row.scope,
        callerId: row.caller_id,
        idempotencyKey: row.idempotency_key,
        requestHash: row.request_hash,
        statusCode: row.status_code,
        responseBody: row.response_body,
      }
      return record
    },

    async saveIdempotency(record) {
      await client.query(
        `INSERT INTO public.operation_idempotency
           (scope, caller_id, idempotency_key, request_hash, status_code, response_body)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (scope, caller_id, idempotency_key) DO NOTHING`,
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

    async getCategoryById(categoryId) {
      const rows = await client.query<CategoryRow>(
        `SELECT category_id, category, subcategory, responsible_department_id,
                default_assignee, sla_days, default_priority, sensitive,
                identity_hiding, auto_resolution_allowed, policy_note, policy_version
         FROM nivaran_source.categories
         WHERE category_id = $1
         FOR SHARE`,
        [categoryId],
      )
      const row = rows.rows[0]
      return row ? mapCategoryRow(row) : null
    },

    async getDepartmentById(departmentId) {
      const rows = await client.query<DepartmentRow>(
        `SELECT department_id, department_name, service_scope, jurisdiction_type,
                jurisdiction_mapping, contact_channel, mock_webhook_id, is_real_contact
         FROM nivaran_source.departments
         WHERE department_id = $1
         FOR SHARE`,
        [departmentId],
      )
      const row = rows.rows[0]
      return row ? mapDepartmentDetailRow(row) : null
    },

    async getGrievanceForUpdate(grievanceId) {
      const res = await client.query<GrievanceRow>(
        `SELECT g.*,
                r.resolution_text,
                r.evidence AS resolution_evidence,
                r.receipt_id
         FROM public.grievances g
         LEFT JOIN public.grievance_resolutions r
           ON r.grievance_id = g.grievance_id
          AND r.resolution_version = g.current_resolution_version
         WHERE g.grievance_id = $1
         FOR UPDATE OF g`,
        [grievanceId],
      )
      const row = res.rows[0]
      return row ? mapGrievance(row, false) : null
    },

      async insertGrievance(record: CreateGrievanceRecord) {
        // Use a savepoint so a unique-reference collision (23505) can be safely
        // retried by the caller without aborting the outer PostgreSQL transaction (25P02).
        await client.query('SAVEPOINT sp_insert_grievance')
        try {
          const res = await client.query<GrievanceRow>(
            `INSERT INTO public.grievances (
               grievance_id, reference, citizen_id, category_id, department_id, assignee,
               broad_location, description, summary, priority, policy_version, policy_snapshot,
               sensitive, identity_hiding, status, due_at, submitted_at, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $17)
             RETURNING *`,
            [
              record.grievanceId,
              record.reference,
              record.citizenId,
              record.categoryId,
              record.departmentId,
              record.assignee,
              record.broadLocation,
              record.description,
              record.summary,
              record.priority,
              record.policyVersion,
              record.policySnapshot ? JSON.stringify(record.policySnapshot) : null,
              record.sensitive,
              record.identityHiding,
              record.status,
              record.dueAt,
              record.submittedAt,
            ],
          )
          if (record.identity) {
            await client.query(
              `INSERT INTO public.grievance_identity
                 (grievance_id, citizen_id, identity_hiding, contact_name, contact_channel, exact_location, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
              [
                record.grievanceId,
                record.citizenId,
                record.identityHiding,
                record.identity.contactName ?? null,
                record.identity.contactChannel ?? null,
                record.identity.exactLocation ?? null,
                record.submittedAt,
              ],
            )
          }
          await client.query('RELEASE SAVEPOINT sp_insert_grievance')
          return mapGrievance(res.rows[0]!, false)
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT sp_insert_grievance').catch(() => {})
          await client.query('RELEASE SAVEPOINT sp_insert_grievance').catch(() => {})
          throw error
        }
      },

      async updateGrievanceVersioned(grievanceId, expectedVersion, patch: UpdateGrievancePatch) {
        const sets: string[] = ['version = version + 1', 'updated_at = $3']
        const values: unknown[] = [grievanceId, expectedVersion, patch.updatedAt]
        const assign = (col: string, val: unknown, cast = '') => {
          values.push(val)
          sets.push(`${col} = $${values.length}${cast}`)
        }
        if ('categoryId' in patch) assign('category_id', patch.categoryId ?? null)
        if ('departmentId' in patch) assign('department_id', patch.departmentId ?? null)
        if ('assignee' in patch) assign('assignee', patch.assignee ?? null)
        if ('summary' in patch) assign('summary', patch.summary ?? null)
        if ('sentiment' in patch) assign('sentiment', patch.sentiment ?? null)
        if ('confidence' in patch) assign('confidence', patch.confidence ?? null)
        if ('priority' in patch) assign('priority', patch.priority)
        if ('policyVersion' in patch) assign('policy_version', patch.policyVersion ?? null)
        if ('policySnapshot' in patch) {
          assign('policy_snapshot', patch.policySnapshot ? JSON.stringify(patch.policySnapshot) : null, '::jsonb')
        }
        if ('sensitive' in patch) assign('sensitive', patch.sensitive)
        if ('identityHiding' in patch) assign('identity_hiding', patch.identityHiding)
        if ('status' in patch) assign('status', patch.status)
        if ('dueAt' in patch) assign('due_at', patch.dueAt ?? null)
        if ('reopenedAt' in patch) assign('reopened_at', patch.reopenedAt ?? null)
        if ('currentResolutionVersion' in patch) assign('current_resolution_version', patch.currentResolutionVersion ?? null)

        const res = await client.query<GrievanceRow>(
          `UPDATE public.grievances
           SET ${sets.join(', ')}
           WHERE grievance_id = $1 AND version = $2
           RETURNING *,
             (SELECT r.resolution_text FROM public.grievance_resolutions r
              WHERE r.grievance_id = public.grievances.grievance_id
                AND r.resolution_version = public.grievances.current_resolution_version) AS resolution_text`,
          values,
        )
        const row = res.rows[0]
        return row ? mapGrievance(row, false) : null
      },

      async insertEvent(event) {
        await client.query(
          `INSERT INTO public.grievance_events
             (event_id, grievance_id, actor_kind, actor_id, previous_status, status, reason, created_at)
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
        return {
          eventId: event.eventId,
          grievanceId: event.grievanceId,
          previous: event.previous,
          status: event.status,
          at: event.at,
        }
      },

      async getWorkOrderById(workOrderId) {
        const res = await client.query<{
          work_order_id: string
          grievance_id: string
          action: StoredWorkOrder['action']
          status: StoredWorkOrder['status']
          receipt_id: string | null
          receipt_outcome: string | null
          receipt_at: Date | string | null
          dispatch_channel: string
          idempotency_key: string
        }>('SELECT * FROM public.work_orders WHERE work_order_id = $1', [workOrderId])
        const row = res.rows[0]
        return row ? mapWorkOrder(row) : null
      },

      async getWorkOrderByIdempotencyKey(idempotencyKey) {
        const res = await client.query<{
          work_order_id: string
          grievance_id: string
          action: StoredWorkOrder['action']
          status: StoredWorkOrder['status']
          receipt_id: string | null
          receipt_outcome: string | null
          receipt_at: Date | string | null
          dispatch_channel: string
          idempotency_key: string
        }>('SELECT * FROM public.work_orders WHERE idempotency_key = $1 FOR UPDATE', [idempotencyKey])
        const row = res.rows[0]
        return row ? mapWorkOrder(row) : null
      },

      async insertWorkOrder(order) {
        const res = await client.query<{
          work_order_id: string
          grievance_id: string
          action: StoredWorkOrder['action']
          status: StoredWorkOrder['status']
          receipt_id: string | null
          receipt_outcome: string | null
          receipt_at: Date | string | null
          dispatch_channel: string
          idempotency_key: string
        }>(
          `INSERT INTO public.work_orders (
             work_order_id, grievance_id, action, simulated, dispatch_channel,
             status, receipt_id, receipt_outcome, receipt_at, idempotency_key, created_at, updated_at
           )
           VALUES ($1, $2, $3, true, $4, $5, $6, $7, $8, $9, $10, $10)
           RETURNING *`,
          [
            order.workOrderId,
            order.grievanceId,
            order.action,
            order.dispatchChannel,
            order.status,
            order.receipt?.receiptId ?? null,
            order.receipt?.outcome ?? null,
            order.receipt?.at ?? null,
            order.idempotencyKey,
            order.at,
          ],
        )
        return mapWorkOrder(res.rows[0]!)
      },

      async updateWorkOrderStatus(workOrderId, status, receipt, at) {
        const res = await client.query<{
          work_order_id: string
          grievance_id: string
          action: StoredWorkOrder['action']
          status: StoredWorkOrder['status']
          receipt_id: string | null
          receipt_outcome: string | null
          receipt_at: Date | string | null
          dispatch_channel: string
          idempotency_key: string
        }>(
          `UPDATE public.work_orders
           SET status = $2, receipt_id = $3, receipt_outcome = $4, receipt_at = $5, updated_at = $6
           WHERE work_order_id = $1 AND status = 'PENDING'
           RETURNING *`,
          [
            workOrderId,
            status,
            receipt?.receiptId ?? null,
            receipt?.outcome ?? null,
            receipt?.at ?? null,
            at,
          ],
        )
        return res.rows[0] ? mapWorkOrder(res.rows[0]) : null
      },

      async insertResolution(resolution: StoredResolution) {
        await client.query(
          `INSERT INTO public.grievance_resolutions (
             grievance_id, resolution_version, actor_kind, actor_id,
             work_order_id, receipt_id, evidence, resolution_text, policy_version, created_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            resolution.grievanceId,
            resolution.resolutionVersion,
            resolution.actorKind,
            resolution.actorId,
            resolution.workOrderId,
            resolution.receiptId,
            resolution.evidence,
            resolution.resolutionText,
            resolution.policyVersion,
            resolution.createdAt,
          ],
        )
        return resolution
      },

      async hasFeedbackDecision(grievanceId, resolutionVersion, decision) {
        const res = await client.query<{ exists: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM public.feedback
             WHERE grievance_id = $1 AND resolution_version = $2 AND decision = $3
           ) AS exists`,
          [grievanceId, resolutionVersion, decision],
        )
        return Boolean(res.rows[0]?.exists)
      },

      async insertFeedback(entry) {
        await client.query('SAVEPOINT sp_insert_feedback')
        try {
          await client.query(
            `INSERT INTO public.feedback (
               feedback_id, grievance_id, citizen_id, resolution_version,
               decision, outcome, rating, dissatisfaction_reason, dissatisfaction_note,
               comment, idempotency_key, created_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
            [
              entry.feedbackId,
              entry.grievanceId,
              entry.citizenId,
              entry.resolutionVersion,
              entry.decision,
              entry.outcome ?? null,
              entry.rating ?? null,
              entry.dissatisfactionReason ?? null,
              entry.dissatisfactionNote ?? null,
              entry.comment,
              entry.idempotencyKey,
              entry.at,
            ],
          )
          await client.query('RELEASE SAVEPOINT sp_insert_feedback')
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT sp_insert_feedback').catch(() => {})
          await client.query('RELEASE SAVEPOINT sp_insert_feedback').catch(() => {})
          const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
          if (code === '42703') {
            // Undefined column fallback when Phase 02 migration has not been applied yet.
            await client.query(
              `INSERT INTO public.feedback (
                 feedback_id, grievance_id, citizen_id, resolution_version,
                 decision, comment, idempotency_key, created_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                entry.feedbackId,
                entry.grievanceId,
                entry.citizenId,
                entry.resolutionVersion,
                entry.decision,
                entry.comment,
                entry.idempotencyKey,
                entry.at,
              ],
            )
            return
          }
          throw error
        }
      },

      async getReviewForUpdate(reviewId) {
        const res = await client.query<{
          review_id: string
          grievance_id: string
          reason: ReviewReason
          status: StoredReview['status']
          reviewer_id: string | null
          decision_reason: string | null
          version: number
          created_at: Date | string
          updated_at: Date | string
        }>('SELECT * FROM public.human_reviews WHERE review_id = $1 FOR UPDATE', [reviewId])
        const row = res.rows[0]
        if (!row) return null
        return {
          reviewId: row.review_id,
          grievanceId: row.grievance_id,
          reason: row.reason,
          status: row.status,
          reviewerId: row.reviewer_id,
          decisionReason: row.decision_reason,
          version: row.version,
          createdAt: iso(row.created_at),
          updatedAt: iso(row.updated_at),
        }
      },

      async hasOpenReview(grievanceId) {
        const res = await client.query<{ exists: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM public.human_reviews WHERE grievance_id = $1 AND status = 'OPEN'
           ) AS exists`,
          [grievanceId],
        )
        return Boolean(res.rows[0]?.exists)
      },

      async insertReview(entry) {
        const res = await client.query<{
          review_id: string
          grievance_id: string
          reason: ReviewReason
          status: StoredReview['status']
          reviewer_id: string | null
          decision_reason: string | null
          version: number
          created_at: Date | string
          updated_at: Date | string
        }>(
          `INSERT INTO public.human_reviews (review_id, grievance_id, reason, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'OPEN', $4, $4)
           RETURNING *`,
          [entry.reviewId, entry.grievanceId, entry.reason, entry.at],
        )
        const row = res.rows[0]!
        return {
          reviewId: row.review_id,
          grievanceId: row.grievance_id,
          reason: row.reason,
          status: row.status,
          reviewerId: row.reviewer_id,
          decisionReason: row.decision_reason,
          version: row.version,
          createdAt: iso(row.created_at),
          updatedAt: iso(row.updated_at),
        }
      },

      async updateReviewVersioned(reviewId, expectedVersion, patch) {
        const res = await client.query<{
          review_id: string
          grievance_id: string
          reason: ReviewReason
          status: StoredReview['status']
          reviewer_id: string | null
          decision_reason: string | null
          version: number
          created_at: Date | string
          updated_at: Date | string
        }>(
          `UPDATE public.human_reviews
           SET status = $3, reviewer_id = $4, decision_reason = $5,
               updated_at = $6, version = version + 1
           WHERE review_id = $1 AND version = $2
           RETURNING *`,
          [reviewId, expectedVersion, patch.status, patch.reviewerId, patch.decisionReason, patch.updatedAt],
        )
        const row = res.rows[0]
        if (!row) return null
        return {
          reviewId: row.review_id,
          grievanceId: row.grievance_id,
          reason: row.reason,
          status: row.status,
          reviewerId: row.reviewer_id,
          decisionReason: row.decision_reason,
          version: row.version,
          createdAt: iso(row.created_at),
          updatedAt: iso(row.updated_at),
        }
      },

      async insertNotification(entry) {
        const res = await client.query<{
          notification_id: string
          citizen_id: string
          grievance_id: string
          event_id: string
          key: NotificationKey
          resolution_version: number | null
          dedupe_key: string
          read_at: Date | string | null
          version: number
          created_at: Date | string
        }>(
          `INSERT INTO public.notifications (
             notification_id, citizen_id, grievance_id, event_id, key,
             channel, resolution_version, dedupe_key, created_at
           )
           VALUES ($1, $2, $3, $4, $5, 'IN_APP', $6, $7, $8)
           ON CONFLICT (dedupe_key) DO NOTHING
           RETURNING *`,
          [
            entry.notificationId,
            entry.citizenId,
            entry.grievanceId,
            entry.eventId,
            entry.key,
            entry.resolutionVersion ?? null,
            entry.dedupeKey,
            entry.createdAt,
          ],
        )
        const row = res.rows[0]
        return row ? mapNotification(row) : null
      },

      async markNotificationReadVersioned(notificationId, citizenId, expectedVersion, readAt) {
        const res = await client.query<{
          notification_id: string
          citizen_id: string
          grievance_id: string
          event_id: string
          key: NotificationKey
          resolution_version: number | null
          dedupe_key: string
          read_at: Date | string | null
          version: number
          created_at: Date | string
        }>(
          `UPDATE public.notifications
           SET read_at = COALESCE(read_at, $4), version = version + 1
           WHERE notification_id = $1 AND citizen_id = $2 AND version = $3
           RETURNING *`,
          [notificationId, citizenId, expectedVersion, readAt],
        )
        const row = res.rows[0]
        return row ? mapNotification(row) : null
      },

      async getNotificationById(notificationId) {
        const res = await client.query<{
          notification_id: string
          citizen_id: string
          grievance_id: string
          event_id: string
          key: NotificationKey
          resolution_version: number | null
          dedupe_key: string
          read_at: Date | string | null
          version: number
          created_at: Date | string
        }>('SELECT * FROM public.notifications WHERE notification_id = $1', [notificationId])
        const row = res.rows[0]
        return row ? mapNotification(row) : null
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
  }

export function createPgGrievanceStore(pool: Pool): GrievanceStore {
  return {
    async withTransaction<T>(fn: (tx: GrievanceTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const result = await fn(createPgGrievanceTx(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async getGrievance(grievanceId, includeIdentity) {
      const sql = includeIdentity
        ? `SELECT g.*, r.resolution_text, r.evidence AS resolution_evidence, r.receipt_id,
                  i.contact_name, i.contact_channel, i.exact_location
           FROM public.grievances g
           LEFT JOIN public.grievance_resolutions r
             ON r.grievance_id = g.grievance_id
            AND r.resolution_version = g.current_resolution_version
           LEFT JOIN public.grievance_identity i ON i.grievance_id = g.grievance_id
           WHERE g.grievance_id = $1`
        : `${GRIEVANCE_SELECT} WHERE g.grievance_id = $1`
      const res = await pool.query<GrievanceRow>(sql, [grievanceId])
      const row = res.rows[0]
      return row ? mapGrievance(row, includeIdentity) : null
    },

    async listGrievances(filters: GrievanceListFilters) {
      const where: string[] = []
      const params: unknown[] = []
      const push = (v: unknown) => {
        params.push(v)
        return `$${params.length}`
      }

      if (filters.citizenId) {
        where.push(`g.citizen_id = ${push(filters.citizenId)}`)
      }
      if (filters.departmentId !== undefined) {
        if (filters.includeUnassigned) {
          where.push(`(g.department_id = ${push(filters.departmentId)} OR g.department_id IS NULL)`)
        } else {
          where.push(`g.department_id = ${push(filters.departmentId)}`)
        }
      }
      if (filters.status) where.push(`g.status = ${push(filters.status)}`)
      if (filters.priority) where.push(`g.priority = ${push(filters.priority)}`)
      if (filters.filterDepartmentId) where.push(`g.department_id = ${push(filters.filterDepartmentId)}`)
      if (filters.search) {
        const escaped = filters.search.replace(/[\\%_]/g, '\\$&')
        const pattern = `%${escaped}%`
        const p = push(pattern)
        where.push(`(g.reference ILIKE ${p} ESCAPE '\\' OR COALESCE(g.summary, '') ILIKE ${p} ESCAPE '\\')`)
      }
      if (filters.cursor) {
        const pAt = push(filters.cursor.at)
        const pId = push(filters.cursor.id)
        where.push(`(g.submitted_at < ${pAt}::timestamptz OR (g.submitted_at = ${pAt}::timestamptz AND g.grievance_id < ${pId}::uuid))`)
      }
      const limitParam = push(filters.limit + 1)
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
      const res = await pool.query<GrievanceRow>(
        `${GRIEVANCE_SELECT} ${clause} ORDER BY g.submitted_at DESC, g.grievance_id DESC LIMIT ${limitParam}`,
        params,
      )
      const hasMore = res.rows.length > filters.limit
      const items = res.rows.slice(0, filters.limit).map(r => mapGrievance(r, false))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.submittedAt, last.grievanceId) : null,
      }
    },

    async listEvents(grievanceId, cursor, limit) {
      const params: unknown[] = [grievanceId]
      let cursorSql = ''
      if (cursor) {
        params.push(cursor.at, cursor.id)
        cursorSql = 'AND (created_at < $2::timestamptz OR (created_at = $2::timestamptz AND event_id < $3::uuid))'
      }
      params.push(limit + 1)
      const res = await pool.query<{
        event_id: string
        grievance_id: string
        previous_status: GrievanceStatus | null
        status: GrievanceStatus
        created_at: Date | string
      }>(
        `SELECT event_id, grievance_id, previous_status, status, created_at
         FROM public.grievance_events
         WHERE grievance_id = $1 ${cursorSql}
         ORDER BY created_at DESC, event_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const items: GrievanceEventDto[] = res.rows.slice(0, limit).map(r => ({
        eventId: r.event_id,
        grievanceId: r.grievance_id,
        previous: r.previous_status,
        status: r.status,
        at: iso(r.created_at),
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor(last.at, last.eventId) : null }
    },

    async getLatestRoutingReceipt(grievanceId) {
      const res = await pool.query<{
        work_order_id: string
        receipt_id: string
        receipt_outcome: string
        receipt_at: Date | string
      }>(
        `SELECT work_order_id, receipt_id, receipt_outcome, receipt_at
         FROM public.work_orders
         WHERE grievance_id = $1
           AND action = 'ROUTING'
           AND status IN ('SENT', 'COMPLETED')
           AND receipt_id IS NOT NULL
           AND receipt_outcome IS NOT NULL
           AND receipt_at IS NOT NULL
         ORDER BY receipt_at DESC, created_at DESC, work_order_id DESC
         LIMIT 1`,
        [grievanceId],
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        workOrderId: row.work_order_id,
        receiptId: row.receipt_id,
        outcome: row.receipt_outcome,
        at: iso(row.receipt_at),
        simulated: true,
      }
    },

    async listResolutions(grievanceId) {
      const res = await pool.query<{
        grievance_id: string
        resolution_version: number
        actor_kind: 'system' | 'human'
        actor_id: string
        work_order_id: string | null
        receipt_id: string | null
        evidence: string
        resolution_text: string
        policy_version: string
        created_at: Date | string
      }>(
        `SELECT grievance_id, resolution_version, actor_kind, actor_id, work_order_id,
                receipt_id, evidence, resolution_text, policy_version, created_at
         FROM public.grievance_resolutions
         WHERE grievance_id = $1
         ORDER BY resolution_version DESC`,
        [grievanceId],
      )
      return res.rows.map(r => ({
        grievanceId: r.grievance_id,
        resolutionVersion: r.resolution_version,
        actorKind: r.actor_kind,
        actorId: r.actor_id,
        workOrderId: r.work_order_id,
        receiptId: r.receipt_id,
        evidence: r.evidence,
        resolutionText: r.resolution_text,
        policyVersion: r.policy_version,
        createdAt: iso(r.created_at),
      }))
    },

    async listFeedback(grievanceId) {
      type FeedbackRow = {
        feedback_id: string
        grievance_id: string
        citizen_id: string
        resolution_version: number
        decision: 'CONFIRM' | 'DISPUTE'
        outcome?: 'COMPLETELY_RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | null
        rating?: number | null
        dissatisfaction_reason?:
          | 'PROBLEM_STILL_EXISTS'
          | 'WORK_INCOMPLETE'
          | 'RECURRED'
          | 'WRONG_LOCATION'
          | 'INCORRECT_INFO'
          | 'EVIDENCE_MISMATCH'
          | 'OTHER'
          | null
        dissatisfaction_note?: string | null
        comment: string | null
        idempotency_key: string
        created_at: Date | string
      }
      let rows: FeedbackRow[]
      try {
        const res = await pool.query<FeedbackRow>(
          `SELECT feedback_id, grievance_id, citizen_id, resolution_version,
                  decision, outcome, rating, dissatisfaction_reason, dissatisfaction_note,
                  comment, idempotency_key, created_at
           FROM public.feedback
           WHERE grievance_id = $1
           ORDER BY created_at ASC, feedback_id ASC`,
          [grievanceId],
        )
        rows = res.rows
      } catch (error) {
        const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
        if (code !== '42703') throw error
        const res = await pool.query<FeedbackRow>(
          `SELECT feedback_id, grievance_id, citizen_id, resolution_version,
                  decision, comment, idempotency_key, created_at
           FROM public.feedback
           WHERE grievance_id = $1
           ORDER BY created_at ASC, feedback_id ASC`,
          [grievanceId],
        )
        rows = res.rows
      }
      return rows.map(r => ({
        feedbackId: r.feedback_id,
        grievanceId: r.grievance_id,
        citizenId: r.citizen_id,
        resolutionVersion: r.resolution_version,
        decision: r.decision,
        outcome: r.outcome ?? null,
        rating: r.rating ?? null,
        dissatisfactionReason: r.dissatisfaction_reason ?? null,
        dissatisfactionNote: r.dissatisfaction_note ?? null,
        comment: r.comment,
        idempotencyKey: r.idempotency_key,
        createdAt: iso(r.created_at),
      }))
    },

    async getLatestReviewForGrievance(grievanceId) {
      const res = await pool.query<{
        review_id: string
        grievance_id: string
        reason: ReviewReason
        status: StoredReview['status']
        reviewer_id: string | null
        decision_reason: string | null
        version: number
        created_at: Date | string
        updated_at: Date | string
      }>(
        `SELECT review_id, grievance_id, reason, status, reviewer_id, decision_reason, version, created_at, updated_at
         FROM public.human_reviews
         WHERE grievance_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [grievanceId],
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        reviewId: row.review_id,
        grievanceId: row.grievance_id,
        reason: row.reason,
        status: row.status,
        reviewerId: row.reviewer_id,
        decisionReason: row.decision_reason,
        version: row.version,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
      }
    },

    async listReviews(filters: ReviewListFilters) {
      const where: string[] = [`hr.status = 'OPEN'`]
      const params: unknown[] = []
      const push = (v: unknown) => {
        params.push(v)
        return `$${params.length}`
      }
      if (!filters.isAdmin) {
        if (filters.includeUnassigned) {
          where.push(`(g.department_id = ${push(filters.departmentId ?? null)} OR g.department_id IS NULL)`)
        } else {
          where.push(`g.department_id = ${push(filters.departmentId ?? null)}`)
        }
      }
      if (filters.cursor) {
        const pAt = push(filters.cursor.at)
        const pId = push(filters.cursor.id)
        where.push(`(hr.created_at < ${pAt}::timestamptz OR (hr.created_at = ${pAt}::timestamptz AND hr.review_id < ${pId}::uuid))`)
      }
      const limitParam = push(filters.limit + 1)
      const res = await pool.query<GrievanceRow & {
        review_id: string
        reason: ReviewReason
        review_version: number
        review_created_at: Date | string
      }>(
        `SELECT hr.review_id, hr.reason, hr.version AS review_version, hr.created_at AS review_created_at,
                g.*
         FROM public.human_reviews hr
         JOIN public.grievances g ON g.grievance_id = hr.grievance_id
         WHERE ${where.join(' AND ')}
         ORDER BY hr.created_at DESC, hr.review_id DESC
         LIMIT ${limitParam}`,
        params,
      )
      const hasMore = res.rows.length > filters.limit
      const slice = res.rows.slice(0, filters.limit)
      const items: ReviewDto[] = slice.map(row => ({
        reviewId: row.review_id,
        grievance: {
          grievanceId: row.grievance_id,
          reference: row.reference,
          status: row.status,
          priority: row.priority,
          categoryId: row.category_id,
          departmentId: row.department_id,
          summary: resolveDisplaySummary(row.summary, row.description),
          submittedAt: iso(row.submitted_at),
          dueAt: isoOrNull(row.due_at),
          version: row.version,
        },
        reason: row.reason,
        version: row.review_version,
      }))
      const last = slice[slice.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(iso(last.review_created_at), last.review_id) : null,
      }
    },

    async listNotifications(citizenId, cursor, limit) {
      const params: unknown[] = [citizenId]
      let cursorSql = ''
      if (cursor) {
        params.push(cursor.at, cursor.id)
        cursorSql = 'AND (created_at < $2::timestamptz OR (created_at = $2::timestamptz AND notification_id < $3::uuid))'
      }
      params.push(limit + 1)
      const res = await pool.query<{
        notification_id: string
        citizen_id: string
        grievance_id: string
        event_id: string
        key: NotificationKey
        resolution_version: number | null
        dedupe_key: string
        read_at: Date | string | null
        version: number
        created_at: Date | string
      }>(
        `SELECT * FROM public.notifications
         WHERE citizen_id = $1 ${cursorSql}
         ORDER BY created_at DESC, notification_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const items = res.rows.slice(0, limit).map(mapNotification)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor(last.createdAt, last.notificationId) : null,
      }
    },

    async listAuditLogs(filters: AuditListFilters) {
      const where: string[] = []
      const params: unknown[] = []
      const push = (v: unknown) => {
        params.push(v)
        return `$${params.length}`
      }
      if (!filters.isAdmin) {
        if (filters.includeUnassigned) {
          where.push(`(g.department_id = ${push(filters.departmentId ?? null)} OR g.department_id IS NULL)`)
        } else {
          where.push(`g.department_id = ${push(filters.departmentId ?? null)}`)
        }
      }
      if (filters.cursor) {
        const pAt = push(filters.cursor.at)
        const pId = push(filters.cursor.id)
        where.push(`(a.created_at < ${pAt}::timestamptz OR (a.created_at = ${pAt}::timestamptz AND a.event_id < ${pId}::uuid))`)
      }
      const limitParam = push(filters.limit + 1)
      const joinSql = filters.isAdmin ? '' : 'JOIN public.grievances g ON g.grievance_id = a.target_id'
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
      const res = await pool.query<{
        event_id: string
        request_id: string
        run_id: string | null
        target_id: string
        created_at: Date | string
        actor: AuditEventDto['actor']
        action: string
        model: string | null
        tool: string | null
        confidence: number | null
        policy_version: string | null
        reason: ReviewReason | null
        outcome: AuditEventDto['outcome']
        decision_summary: string
      }>(
        `SELECT a.event_id, a.request_id, a.run_id, a.target_id, a.created_at, a.actor,
                a.action, a.model, a.tool, a.confidence, a.policy_version, a.reason,
                a.outcome, a.decision_summary
         FROM public.audit_logs a
         ${joinSql}
         ${whereSql}
         ORDER BY a.created_at DESC, a.event_id DESC
         LIMIT ${limitParam}`,
        params,
      )
      const hasMore = res.rows.length > filters.limit
      const items: AuditEventDto[] = res.rows.slice(0, filters.limit).map(r => ({
        eventId: r.event_id,
        requestId: r.request_id,
        runId: r.run_id,
        targetId: r.target_id,
        at: iso(r.created_at),
        actor: r.actor,
        action: r.action,
        model: r.model,
        tool: r.tool,
        confidence: r.confidence,
        policyVersion: r.policy_version,
        reason: r.reason,
        outcome: r.outcome,
        decisionSummary: sanitizeAuditSummary(r.decision_summary),
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor(last.at, last.eventId) : null }
    },
  }
}
