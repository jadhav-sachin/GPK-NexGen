import { randomUUID } from 'node:crypto'
import type { WorkOrderHistoryItem } from '@nivaran/contracts'
import type { GrievanceStore, StoredGrievance, StoredWorkOrder } from '../grievances/index.js'
import type {
  ExtensionIdempotencyRecord,
  ExtensionStore,
  ExtensionTx,
  StoredDepartmentTask,
  StoredEscalationEvent,
  StoredEscalationRecord,
  StoredTaskTransfer,
} from './types.js'

type MemSnapshot = {
  tasks: Map<string, StoredDepartmentTask>
  transfers: Map<string, StoredTaskTransfer[]>
  escalations: Map<string, StoredEscalationRecord>
  escalationEvents: Map<string, StoredEscalationEvent[]>
  idempotency: Map<string, ExtensionIdempotencyRecord>
}

export function createInMemoryExtensionStore(grievanceStore: GrievanceStore): ExtensionStore {
  let state: MemSnapshot = {
    tasks: new Map(),
    transfers: new Map(),
    escalations: new Map(),
    escalationEvents: new Map(),
    idempotency: new Map(),
  }

  // Track work order timestamps in memory since GrievanceStore.workOrders doesn't expose createdAt/updatedAt on StoredWorkOrder.
  const workOrderLog = new Map<string, WorkOrderHistoryItem>()
  let txQueue: Promise<void> = Promise.resolve()

  function hydrateTask(task: StoredDepartmentTask, transfersMap: Map<string, StoredTaskTransfer[]>): StoredDepartmentTask {
    return {
      ...task,
      dependsOnTaskIds: [...task.dependsOnTaskIds],
      transfers: [...(transfersMap.get(task.taskId) ?? [])],
    }
  }

  return {
    async withTransaction<T>(fn: (tx: ExtensionTx) => Promise<T>): Promise<T> {
      const release = txQueue
      let resolveNext!: () => void
      txQueue = new Promise<void>(r => {
        resolveNext = r
      })
      await release
      try {
        const draft = structuredClone(state)
        return await grievanceStore.withTransaction(async gTx => {
          const tx: ExtensionTx = {
            getGrievance: id => gTx.getGrievanceForUpdate(id),
            getGrievanceForUpdate: id => gTx.getGrievanceForUpdate(id),
            async getIdempotency(scope, callerId, key) {
              return draft.idempotency.get(`${scope}:${callerId}:${key}`) ?? null
            },
            async saveIdempotency(record) {
              draft.idempotency.set(`${record.scope}:${record.callerId}:${record.idempotencyKey}`, record)
            },

            async listTasksByGrievance(grievanceId) {
              const out: StoredDepartmentTask[] = []
              for (const t of draft.tasks.values()) {
                if (t.grievanceId === grievanceId) {
                  out.push(hydrateTask(t, draft.transfers))
                }
              }
              return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            },

            async getTaskForUpdate(taskId) {
              const t = draft.tasks.get(taskId)
              return t ? hydrateTask(t, draft.transfers) : null
            },

            async insertTask(input) {
              const rec: StoredDepartmentTask = {
                taskId: input.taskId,
                grievanceId: input.grievanceId,
                title: input.title,
                departmentId: input.departmentId,
                owner: input.owner,
                dueAt: input.dueAt,
                status: input.status,
                required: input.required,
                dependsOnTaskIds: [...input.dependsOnTaskIds],
                loopDetected: false,
                loopSeniorAlerted: false,
                progressNote: null,
                version: 1,
                createdAt: input.at,
                updatedAt: input.at,
                transfers: [],
              }
              draft.tasks.set(rec.taskId, rec)
              return hydrateTask(rec, draft.transfers)
            },

            async updateTaskVersioned(taskId, expectedVersion, patch) {
              const cur = draft.tasks.get(taskId)
              if (!cur || cur.version !== expectedVersion) return null
              const next: StoredDepartmentTask = {
                ...cur,
                ...(patch.status !== undefined ? { status: patch.status } : {}),
                ...(patch.departmentId !== undefined ? { departmentId: patch.departmentId } : {}),
                ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
                ...(patch.progressNote !== undefined ? { progressNote: patch.progressNote } : {}),
                ...(patch.loopDetected !== undefined ? { loopDetected: patch.loopDetected } : {}),
                ...(patch.loopSeniorAlerted !== undefined ? { loopSeniorAlerted: patch.loopSeniorAlerted } : {}),
                version: cur.version + 1,
                updatedAt: patch.updatedAt,
              }
              draft.tasks.set(taskId, next)
              return hydrateTask(next, draft.transfers)
            },

            async insertTaskTransfer(transfer) {
              const list = draft.transfers.get(transfer.taskId) ?? []
              list.push(transfer)
              draft.transfers.set(transfer.taskId, list)
            },

            async hasOpenRequiredTasks(grievanceId) {
              for (const t of draft.tasks.values()) {
                if (t.grievanceId === grievanceId && t.required && t.status !== 'COMPLETED') {
                  return true
                }
              }
              return false
            },

            async getEscalationForUpdate(grievanceId) {
              return draft.escalations.get(grievanceId) ?? null
            },

            async upsertEscalation(record) {
              draft.escalations.set(record.grievanceId, record)
              return record
            },

            async listEscalationEvents(grievanceId) {
              return [...(draft.escalationEvents.get(grievanceId) ?? [])]
            },

            async insertEscalationEventIfNew(event) {
              const list = draft.escalationEvents.get(event.grievanceId) ?? []
              const existing = list.find(e => e.dedupeKey === event.dedupeKey)
              if (existing) return { created: false, event: existing }
              list.push(event)
              draft.escalationEvents.set(event.grievanceId, list)
              return { created: true, event }
            },

            async listDueEscalations(nowIso, limit) {
              const nowMs = Date.parse(nowIso)
              const due: StoredEscalationRecord[] = []
              for (const esc of draft.escalations.values()) {
                if (
                  !esc.requiresHumanIntervention &&
                  esc.nextDeadlineAt &&
                  Date.parse(esc.nextDeadlineAt) <= nowMs
                ) {
                  due.push(esc)
                  if (due.length >= limit) break
                }
              }
              return due
            },

            async listWorkOrdersByGrievance(grievanceId) {
              const items: WorkOrderHistoryItem[] = []
              for (const item of workOrderLog.values()) {
                if (item.grievanceId === grievanceId) items.push(item)
              }
              return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            },

            async insertEscalationWorkOrder(input) {
              const existing = gTx.getWorkOrderByIdempotencyKey
                ? await gTx.getWorkOrderByIdempotencyKey(input.idempotencyKey)
                : null
              if (existing) return existing
              const created: StoredWorkOrder = {
                workOrderId: input.workOrderId,
                grievanceId: input.grievanceId,
                action: 'ESCALATION',
                simulated: true,
                dispatchChannel: input.dispatchChannel,
                status: 'PENDING',
                receipt: null,
                idempotencyKey: input.idempotencyKey,
              }
              await gTx.insertWorkOrder({ ...created, at: input.at })
              workOrderLog.set(created.workOrderId, {
                ...created,
                createdAt: input.at,
                updatedAt: input.at,
              })
              return created
            },

            async updateWorkOrderStatus(input) {
              const updated = await gTx.updateWorkOrderStatus(input.workOrderId, input.status, input.receipt, input.at)
              if (updated) {
                const prev = workOrderLog.get(updated.workOrderId)
                workOrderLog.set(updated.workOrderId, {
                  ...updated,
                  createdAt: prev?.createdAt ?? input.at,
                  updatedAt: input.at,
                })
              }
              return updated
            },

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
          state = draft
          return result
        })
      } finally {
        resolveNext()
      }
    },

    async listTasksByGrievance(grievanceId) {
      const out: StoredDepartmentTask[] = []
      for (const t of state.tasks.values()) {
        if (t.grievanceId === grievanceId) {
          out.push(hydrateTask(t, state.transfers))
        }
      }
      return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },

    async hasOpenRequiredTasks(grievanceId) {
      for (const t of state.tasks.values()) {
        if (t.grievanceId === grievanceId && t.required && t.status !== 'COMPLETED') {
          return true
        }
      }
      return false
    },

    async getEscalationState(grievanceId) {
      const grievance = await grievanceStore.withTransaction(tx => tx.getGrievanceForUpdate(grievanceId))
      return {
        grievance,
        escalation: state.escalations.get(grievanceId) ?? null,
        events: [...(state.escalationEvents.get(grievanceId) ?? [])],
      }
    },

    async listWorkOrdersByGrievance(grievanceId) {
      const items: WorkOrderHistoryItem[] = []
      for (const item of workOrderLog.values()) {
        if (item.grievanceId === grievanceId) items.push(item)
      }
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },

    async getGrievance(grievanceId): Promise<StoredGrievance | null> {
      return grievanceStore.withTransaction(tx => tx.getGrievanceForUpdate(grievanceId))
    },
  }
}

export function unusedUuidHelper(): string {
  return randomUUID()
}
