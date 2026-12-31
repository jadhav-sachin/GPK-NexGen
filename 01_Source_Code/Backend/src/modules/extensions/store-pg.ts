import type { Pool, PoolClient } from 'pg'
import type { WorkOrderHistoryItem } from '@nivaran/contracts'
import { createPgGrievanceTx } from '../grievances/index.js'
import type {
  ExtensionStore,
  ExtensionTx,
  StoredDepartmentTask,
  StoredEscalationEvent,
  StoredEscalationRecord,
  StoredTaskTransfer,
} from './types.js'

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function isoOrNull(v: Date | string | null | undefined): string | null {
  return v ? iso(v) : null
}

type TaskRow = {
  task_id: string
  grievance_id: string
  title: string
  department_id: string
  owner: string | null
  due_at: Date | string | null
  status: StoredDepartmentTask['status']
  required: boolean
  loop_detected: boolean
  loop_senior_alerted: boolean
  progress_note: string | null
  version: number
  created_at: Date | string
  updated_at: Date | string
}

type TransferRow = {
  transfer_id: string
  task_id: string
  from_department_id: string
  to_department_id: string
  reason: string
  progress_note: string | null
  progress_hash: string
  actor_role: StoredTaskTransfer['actorRole']
  actor_id: string
  loop_detected: boolean
  created_at: Date | string
}

type EscalationRow = {
  grievance_id: string
  current_level: StoredEscalationRecord['currentLevel']
  current_owner_role: StoredEscalationRecord['currentOwnerRole']
  current_owner_label: string
  current_owner_user_id?: string | null
  next_deadline_at: Date | string | null
  dispute_reopen_count: number
  requires_human_intervention: boolean
  human_intervention_reason: string | null
  version: number
  updated_at: Date | string
}

type EscalationEventRow = {
  event_id: string
  grievance_id: string
  level: StoredEscalationEvent['level']
  trigger: StoredEscalationEvent['trigger']
  owner_role: StoredEscalationEvent['ownerRole']
  owner_label: string
  owner_user_id?: string | null
  deadline_at: Date | string | null
  work_order_id: string | null
  receipt_id: string | null
  simulated: true
  reason: string
  dedupe_key: string
  created_at: Date | string
}

function mapTransfer(row: TransferRow): StoredTaskTransfer {
  return {
    transferId: row.transfer_id,
    taskId: row.task_id,
    fromDepartmentId: row.from_department_id,
    toDepartmentId: row.to_department_id,
    reason: row.reason,
    progressNote: row.progress_note,
    progressHash: row.progress_hash,
    actorRole: row.actor_role,
    actorId: row.actor_id,
    loopDetected: row.loop_detected,
    createdAt: iso(row.created_at),
  }
}

function mapEscalation(row: EscalationRow): StoredEscalationRecord {
  return {
    grievanceId: row.grievance_id,
    currentLevel: row.current_level,
    currentOwnerRole: row.current_owner_role,
    currentOwnerLabel: row.current_owner_label,
    currentOwnerUserId: row.current_owner_user_id ?? null,
    nextDeadlineAt: isoOrNull(row.next_deadline_at),
    disputeReopenCount: row.dispute_reopen_count,
    requiresHumanIntervention: row.requires_human_intervention,
    humanInterventionReason: row.human_intervention_reason,
    version: row.version,
    updatedAt: iso(row.updated_at),
  }
}

function mapEscalationEvent(row: EscalationEventRow): StoredEscalationEvent {
  return {
    eventId: row.event_id,
    grievanceId: row.grievance_id,
    level: row.level,
    trigger: row.trigger,
    ownerRole: row.owner_role,
    ownerLabel: row.owner_label,
    ownerUserId: row.owner_user_id ?? null,
    deadlineAt: isoOrNull(row.deadline_at),
    workOrderId: row.work_order_id,
    receiptId: row.receipt_id,
    simulated: true,
    reason: row.reason,
    dedupeKey: row.dedupe_key,
    createdAt: iso(row.created_at),
  }
}

async function hydrateTasks(client: Pool | PoolClient, rows: TaskRow[]): Promise<StoredDepartmentTask[]> {
  if (rows.length === 0) return []
  const ids = rows.map(r => r.task_id)
  const depsRes = await client.query<{ task_id: string; depends_on_task_id: string }>(
    `SELECT task_id, depends_on_task_id FROM public.department_task_dependencies WHERE task_id = ANY($1::uuid[])`,
    [ids],
  )
  const transfersRes = await client.query<TransferRow>(
    `SELECT * FROM public.department_task_transfers WHERE task_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
    [ids],
  )
  const depsMap = new Map<string, string[]>()
  for (const d of depsRes.rows) {
    const arr = depsMap.get(d.task_id) ?? []
    arr.push(d.depends_on_task_id)
    depsMap.set(d.task_id, arr)
  }
  const trMap = new Map<string, StoredTaskTransfer[]>()
  for (const tr of transfersRes.rows) {
    const arr = trMap.get(tr.task_id) ?? []
    arr.push(mapTransfer(tr))
    trMap.set(tr.task_id, arr)
  }
  return rows.map(r => ({
    taskId: r.task_id,
    grievanceId: r.grievance_id,
    title: r.title,
    departmentId: r.department_id,
    owner: r.owner,
    dueAt: isoOrNull(r.due_at),
    status: r.status,
    required: r.required,
    dependsOnTaskIds: depsMap.get(r.task_id) ?? [],
    loopDetected: r.loop_detected,
    loopSeniorAlerted: r.loop_senior_alerted,
    progressNote: r.progress_note,
    version: r.version,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    transfers: trMap.get(r.task_id) ?? [],
  }))
}

async function listWorkOrdersQuery(client: Pool | PoolClient, grievanceId: string): Promise<WorkOrderHistoryItem[]> {
  const res = await client.query<{
    work_order_id: string
    grievance_id: string
    action: WorkOrderHistoryItem['action']
    simulated: true
    dispatch_channel: string
    status: WorkOrderHistoryItem['status']
    receipt_id: string | null
    receipt_outcome: string | null
    receipt_at: Date | string | null
    created_at: Date | string
    updated_at: Date | string
  }>(
    `SELECT work_order_id, grievance_id, action, simulated, dispatch_channel, status,
            receipt_id, receipt_outcome, receipt_at, created_at, updated_at
       FROM public.work_orders
      WHERE grievance_id = $1
      ORDER BY created_at ASC`,
    [grievanceId],
  )
  return res.rows.map(r => ({
    workOrderId: r.work_order_id,
    grievanceId: r.grievance_id,
    action: r.action,
    simulated: true,
    dispatchChannel: r.dispatch_channel,
    status: r.status,
    receipt:
      r.receipt_id && r.receipt_outcome && r.receipt_at
        ? { receiptId: r.receipt_id, outcome: r.receipt_outcome, at: iso(r.receipt_at) }
        : null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  }))
}

export function createPgExtensionStore(pool: Pool): ExtensionStore {
  return {
    async withTransaction<T>(fn: (tx: ExtensionTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const gTx = createPgGrievanceTx(client)
        const tx: ExtensionTx = {
          getGrievance: id => gTx.getGrievanceForUpdate(id),
          getGrievanceForUpdate: id => gTx.getGrievanceForUpdate(id),
          async getLiveEscalationHours(grievanceId) {
            const res = await client.query<{
              supervisor_escalation_hours: number
              senior_escalation_hours: number
            }>(
              `SELECT supervisor_escalation_hours, senior_escalation_hours
                 FROM public.grievance_dynamic_state
                WHERE grievance_id = $1`,
              [grievanceId],
            )
            const row = res.rows[0]
            if (!row) return null
            return {
              supervisorHours: row.supervisor_escalation_hours,
              seniorHours: row.senior_escalation_hours,
            }
          },
          getIdempotency: (scope, callerId, key) => gTx.getIdempotency(scope, callerId, key),
          saveIdempotency: record => gTx.saveIdempotency(record),

          async listTasksByGrievance(grievanceId) {
            const res = await client.query<TaskRow>(
              `SELECT * FROM public.department_tasks WHERE grievance_id = $1 ORDER BY created_at ASC`,
              [grievanceId],
            )
            return hydrateTasks(client, res.rows)
          },

          async getTaskForUpdate(taskId) {
            const res = await client.query<TaskRow>(
              `SELECT * FROM public.department_tasks WHERE task_id = $1 FOR UPDATE`,
              [taskId],
            )
            const hydrated = await hydrateTasks(client, res.rows)
            return hydrated[0] ?? null
          },

          async insertTask(input) {
            const res = await client.query<TaskRow>(
              `INSERT INTO public.department_tasks
                 (task_id, grievance_id, title, department_id, owner, due_at, status, required, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
               RETURNING *`,
              [
                input.taskId,
                input.grievanceId,
                input.title,
                input.departmentId,
                input.owner,
                input.dueAt,
                input.status,
                input.required,
                input.at,
              ],
            )
            for (const depId of input.dependsOnTaskIds) {
              await client.query(
                `INSERT INTO public.department_task_dependencies (task_id, depends_on_task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                [input.taskId, depId],
              )
            }
            const hydrated = await hydrateTasks(client, res.rows)
            return hydrated[0]!
          },

          async updateTaskVersioned(taskId, expectedVersion, patch) {
            const res = await client.query<TaskRow>(
              `UPDATE public.department_tasks
                  SET status = COALESCE($3, status),
                      department_id = COALESCE($4, department_id),
                      owner = COALESCE($5, owner),
                      progress_note = COALESCE($6, progress_note),
                      loop_detected = COALESCE($7, loop_detected),
                      loop_senior_alerted = COALESCE($8, loop_senior_alerted),
                      version = version + 1,
                      updated_at = $9
                WHERE task_id = $1 AND version = $2
                RETURNING *`,
              [
                taskId,
                expectedVersion,
                patch.status ?? null,
                patch.departmentId ?? null,
                patch.owner ?? null,
                patch.progressNote ?? null,
                patch.loopDetected ?? null,
                patch.loopSeniorAlerted ?? null,
                patch.updatedAt,
              ],
            )
            const hydrated = await hydrateTasks(client, res.rows)
            return hydrated[0] ?? null
          },

          async insertTaskTransfer(transfer) {
            await client.query(
              `INSERT INTO public.department_task_transfers
                 (transfer_id, task_id, from_department_id, to_department_id, reason, progress_note, progress_hash, actor_role, actor_id, loop_detected, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
              [
                transfer.transferId,
                transfer.taskId,
                transfer.fromDepartmentId,
                transfer.toDepartmentId,
                transfer.reason,
                transfer.progressNote,
                transfer.progressHash,
                transfer.actorRole,
                transfer.actorId,
                transfer.loopDetected,
                transfer.createdAt,
              ],
            )
          },

          async hasOpenRequiredTasks(grievanceId) {
            const res = await client.query<{ exists: boolean }>(
              `SELECT EXISTS(
                 SELECT 1 FROM public.department_tasks
                  WHERE grievance_id = $1 AND required = true AND status <> 'COMPLETED'
               ) AS exists`,
              [grievanceId],
            )
            return Boolean(res.rows[0]?.exists)
          },

          async getEscalationForUpdate(grievanceId) {
            const res = await client.query<EscalationRow>(
              `SELECT * FROM public.grievance_escalations WHERE grievance_id = $1 FOR UPDATE`,
              [grievanceId],
            )
            return res.rows[0] ? mapEscalation(res.rows[0]) : null
          },

          async upsertEscalation(record) {
            const res = await client.query<EscalationRow>(
              `INSERT INTO public.grievance_escalations
                 (grievance_id, current_level, current_owner_role, current_owner_label, current_owner_user_id,
                  next_deadline_at, dispute_reopen_count, requires_human_intervention, human_intervention_reason,
                  version, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
               ON CONFLICT (grievance_id) DO UPDATE SET
                 current_level = EXCLUDED.current_level,
                 current_owner_role = EXCLUDED.current_owner_role,
                 current_owner_label = EXCLUDED.current_owner_label,
                 current_owner_user_id = EXCLUDED.current_owner_user_id,
                 next_deadline_at = EXCLUDED.next_deadline_at,
                 dispute_reopen_count = EXCLUDED.dispute_reopen_count,
                 requires_human_intervention = EXCLUDED.requires_human_intervention,
                 human_intervention_reason = EXCLUDED.human_intervention_reason,
                 version = EXCLUDED.version,
                 updated_at = EXCLUDED.updated_at
               RETURNING *`,
              [
                record.grievanceId,
                record.currentLevel,
                record.currentOwnerRole,
                record.currentOwnerLabel,
                record.currentOwnerUserId ?? null,
                record.nextDeadlineAt,
                record.disputeReopenCount,
                record.requiresHumanIntervention,
                record.humanInterventionReason,
                record.version,
                record.updatedAt,
              ],
            )
            if (record.currentOwnerUserId) {
              await client.query(
                `UPDATE public.grievances SET assigned_officer_id = $2 WHERE grievance_id = $1`,
                [record.grievanceId, record.currentOwnerUserId],
              )
            }
            return mapEscalation(res.rows[0]!)
          },

          async listEscalationEvents(grievanceId) {
            const res = await client.query<EscalationEventRow>(
              `SELECT * FROM public.grievance_escalation_events WHERE grievance_id = $1 ORDER BY created_at ASC`,
              [grievanceId],
            )
            return res.rows.map(mapEscalationEvent)
          },

          async insertEscalationEventIfNew(event) {
            const res = await client.query<EscalationEventRow>(
              `INSERT INTO public.grievance_escalation_events
                 (event_id, grievance_id, level, trigger, owner_role, owner_label, owner_user_id, deadline_at,
                  work_order_id, receipt_id, simulated, reason, dedupe_key, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, $12, $13)
               ON CONFLICT (dedupe_key) DO NOTHING
               RETURNING *`,
              [
                event.eventId,
                event.grievanceId,
                event.level,
                event.trigger,
                event.ownerRole,
                event.ownerLabel,
                event.ownerUserId ?? null,
                event.deadlineAt,
                event.workOrderId,
                event.receiptId,
                event.reason,
                event.dedupeKey,
                event.createdAt,
              ],
            )
            if (res.rows[0]) return { created: true, event: mapEscalationEvent(res.rows[0]) }
            const existing = await client.query<EscalationEventRow>(
              `SELECT * FROM public.grievance_escalation_events WHERE dedupe_key = $1`,
              [event.dedupeKey],
            )
            return { created: false, event: mapEscalationEvent(existing.rows[0]!) }
          },

          async listDueEscalations(nowIso, limit) {
            const res = await client.query<EscalationRow>(
              `SELECT * FROM public.grievance_escalations
                WHERE requires_human_intervention = false
                  AND next_deadline_at IS NOT NULL
                  AND next_deadline_at <= $1
                ORDER BY next_deadline_at ASC
                LIMIT $2`,
              [nowIso, limit],
            )
            return res.rows.map(mapEscalation)
          },

          listWorkOrdersByGrievance: grievanceId => listWorkOrdersQuery(client, grievanceId),

          async insertEscalationWorkOrder(input) {
            const existing = gTx.getWorkOrderByIdempotencyKey
              ? await gTx.getWorkOrderByIdempotencyKey(input.idempotencyKey)
              : null
            if (existing) return existing
            const order = {
              workOrderId: input.workOrderId,
              grievanceId: input.grievanceId,
              action: 'ESCALATION' as const,
              simulated: true as const,
              dispatchChannel: input.dispatchChannel,
              status: 'PENDING' as const,
              receipt: null,
              idempotencyKey: input.idempotencyKey,
            }
            await gTx.insertWorkOrder({ ...order, at: input.at })
            return order
          },

          updateWorkOrderStatus: input => gTx.updateWorkOrderStatus(input.workOrderId, input.status, input.receipt, input.at),
          async insertGrievanceEvent(input) {
            await gTx.insertEvent({
              eventId: input.eventId,
              grievanceId: input.grievanceId,
              actorKind: input.actorKind,
              actorId: input.actorId,
              previous: input.previous,
              status: input.status,
              reason: input.reason,
              at: input.at,
            })
          },
          async insertNotificationIfNew(input) {
            await gTx.insertNotification({
              notificationId: input.notificationId,
              citizenId: input.citizenId,
              grievanceId: input.grievanceId,
              eventId: input.eventId,
              key: input.key,
              dedupeKey: input.dedupeKey,
              createdAt: input.createdAt,
            })
          },
          hasOpenReview: grievanceId => gTx.hasOpenReview(grievanceId),
          async insertReview(input) {
            await gTx.insertReview(input)
          },
          insertAuditLog: input => gTx.insertAuditLog(input),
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

    async listTasksByGrievance(grievanceId) {
      const res = await pool.query<TaskRow>(
        `SELECT * FROM public.department_tasks WHERE grievance_id = $1 ORDER BY created_at ASC`,
        [grievanceId],
      )
      return hydrateTasks(pool, res.rows)
    },

    async hasOpenRequiredTasks(grievanceId) {
      const res = await pool.query<{ exists: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM public.department_tasks
            WHERE grievance_id = $1 AND required = true AND status <> 'COMPLETED'
         ) AS exists`,
        [grievanceId],
      )
      return Boolean(res.rows[0]?.exists)
    },

    async getEscalationState(grievanceId) {
      const gTx = createPgGrievanceTx(pool as unknown as PoolClient)
      const [grievance, escRes, eventsRes] = await Promise.all([
        gTx.getGrievanceForUpdate(grievanceId),
        pool.query<EscalationRow>(`SELECT * FROM public.grievance_escalations WHERE grievance_id = $1`, [grievanceId]),
        pool.query<EscalationEventRow>(
          `SELECT * FROM public.grievance_escalation_events WHERE grievance_id = $1 ORDER BY created_at ASC`,
          [grievanceId],
        ),
      ])
      return {
        grievance,
        escalation: escRes.rows[0] ? mapEscalation(escRes.rows[0]) : null,
        events: eventsRes.rows.map(mapEscalationEvent),
      }
    },

    listWorkOrdersByGrievance: grievanceId => listWorkOrdersQuery(pool, grievanceId),

    async getGrievance(grievanceId) {
      const gTx = createPgGrievanceTx(pool as unknown as PoolClient)
      return gTx.getGrievanceForUpdate(grievanceId)
    },
  }
}
