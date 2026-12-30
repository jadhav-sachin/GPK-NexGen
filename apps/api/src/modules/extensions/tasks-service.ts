import { createHash, randomUUID } from 'node:crypto'
import { departmentTask as departmentTaskSchema, type DepartmentTask } from '@nivaran/contracts'
import { canAccessGrievance } from '../auth/index.js'
import type { DomainCaller, HumanCaller } from '../grievances/index.js'
import { DomainError, hashRequestPayload, sanitizeAuditSummary, type PolicyRepository } from '../policy/index.js'
import type { ExtensionStore, ExtensionTx, StoredDepartmentTask } from './types.js'

function sha256Text(value: string): string {
  return createHash('sha256').update(value.trim()).digest('hex')
}

function toTaskDto(task: StoredDepartmentTask): DepartmentTask {
  return departmentTaskSchema.parse({
    taskId: task.taskId,
    grievanceId: task.grievanceId,
    title: task.title,
    departmentId: task.departmentId,
    owner: task.owner,
    dueAt: task.dueAt,
    status: task.status,
    required: task.required,
    dependsOnTaskIds: [...task.dependsOnTaskIds],
    loopDetected: task.loopDetected,
    loopSeniorAlerted: task.loopSeniorAlerted,
    progressNote: task.progressNote,
    version: task.version,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    transfers: task.transfers.map(tr => ({
      transferId: tr.transferId,
      taskId: tr.taskId,
      fromDepartmentId: tr.fromDepartmentId,
      toDepartmentId: tr.toDepartmentId,
      reason: tr.reason,
      progressNote: tr.progressNote,
      actorRole: tr.actorRole,
      actorId: tr.actorId,
      loopDetected: tr.loopDetected,
      createdAt: tr.createdAt,
    })),
  })
}

function assertStaff(caller: HumanCaller): void {
  const role = caller.principal.profile.role
  if (role !== 'officer' && role !== 'admin') {
    throw new DomainError('FORBIDDEN', 'Only authorized staff can manage department tasks')
  }
}

function assertTaskAccess(caller: HumanCaller, grievance: { citizenId: string; departmentId: string | null; identityHiding: boolean }, taskDepartmentId?: string): void {
  if (caller.principal.profile.role === 'admin') return
  if (
    canAccessGrievance(caller.principal, {
      citizenId: grievance.citizenId,
      departmentId: grievance.departmentId,
      identityHiding: grievance.identityHiding,
    })
  ) {
    return
  }
  if (
    caller.principal.profile.role === 'officer' &&
    taskDepartmentId &&
    caller.principal.profile.departmentId === taskDepartmentId &&
    !grievance.identityHiding
  ) {
    return
  }
  throw new DomainError('FORBIDDEN', 'Not authorized to access tasks for this grievance')
}

function detectDependencyCycle(
  existingTasks: readonly StoredDepartmentTask[],
  candidateTaskId: string,
  dependsOnIds: readonly string[],
): boolean {
  const adj = new Map<string, readonly string[]>()
  for (const t of existingTasks) {
    adj.set(t.taskId, t.dependsOnTaskIds)
  }
  adj.set(candidateTaskId, dependsOnIds)

  const visited = new Set<string>()
  const stack = [...dependsOnIds]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === candidateTaskId) return true
    if (visited.has(current)) continue
    visited.add(current)
    const nextDeps = adj.get(current)
    if (nextDeps) {
      for (const dep of nextDeps) stack.push(dep)
    }
  }
  return false
}

async function checkIdem<T>(
  tx: ExtensionTx,
  scope: string,
  callerId: string,
  idempotencyKey: string,
  payload: unknown,
): Promise<{ hit: true; value: T } | { hit: false; requestHash: string }> {
  const requestHash = hashRequestPayload(payload)
  const existing = await tx.getIdempotency(scope, callerId, idempotencyKey)
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
    }
    return { hit: true, value: existing.responseBody as T }
  }
  return { hit: false, requestHash }
}

export function createTasksService(deps: {
  readonly store: ExtensionStore
  readonly policies: PolicyRepository
  readonly now?: () => Date
}) {
  const { store, policies } = deps
  const now = deps.now ?? (() => new Date())

  return {
    async listTasks(caller: HumanCaller, grievanceId: string): Promise<DepartmentTask[]> {
      const grievance = await store.getGrievance(grievanceId)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
      const tasks = await store.listTasksByGrievance(grievanceId)
      const deptMatch = tasks.some(t => t.departmentId === caller.principal.profile.departmentId)
      if (
        !canAccessGrievance(caller.principal, {
          citizenId: grievance.citizenId,
          departmentId: grievance.departmentId,
          identityHiding: grievance.identityHiding,
        }) &&
        !(caller.principal.profile.role === 'officer' && deptMatch && !grievance.identityHiding)
      ) {
        throw new DomainError('FORBIDDEN', 'Not authorized to view tasks for this grievance')
      }
      return tasks.map(toTaskDto)
    },

    async hasOpenRequiredTasks(grievanceId: string): Promise<boolean> {
      return store.hasOpenRequiredTasks(grievanceId)
    },

    async createTask(
      caller: HumanCaller,
      grievanceId: string,
      input: {
        readonly title: string
        readonly departmentId: string
        readonly owner?: string | undefined
        readonly dueAt?: string | undefined
        readonly required?: boolean | undefined
        readonly dependsOnTaskIds?: readonly string[] | undefined
        readonly idempotencyKey: string
      },
    ): Promise<DepartmentTask> {
      assertStaff(caller)
      const callerId = caller.principal.profile.userId
      const scope = `task_create:${grievanceId}`

      const dept = await policies.getDepartmentById(input.departmentId)
      if (!dept) {
        throw new DomainError('VALIDATION', `Unknown departmentId: ${input.departmentId}`)
      }

      return store.withTransaction(async tx => {
        const idem = await checkIdem<DepartmentTask>(tx, scope, callerId, input.idempotencyKey, input)
        if (idem.hit) return departmentTaskSchema.parse(idem.value)

        const grievance = await tx.getGrievanceForUpdate(grievanceId)
        if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertTaskAccess(caller, grievance, input.departmentId)

        const existingTasks = await tx.listTasksByGrievance(grievanceId)
        const existingById = new Map(existingTasks.map(t => [t.taskId, t]))
        const uniqueDeps = [...new Set(input.dependsOnTaskIds ?? [])]

        for (const depId of uniqueDeps) {
          if (!existingById.has(depId)) {
            throw new DomainError('VALIDATION', `Dependency task ${depId} does not belong to this grievance`)
          }
        }

        const taskId = randomUUID()
        if (detectDependencyCycle(existingTasks, taskId, uniqueDeps)) {
          throw new DomainError('CONFLICT', 'Circular task dependency detected')
        }

        const hasIncompleteDep = uniqueDeps.some(depId => existingById.get(depId)?.status !== 'COMPLETED')
        const initialStatus = hasIncompleteDep ? 'BLOCKED' : 'OPEN'
        const at = now().toISOString()

        const created = await tx.insertTask({
          taskId,
          grievanceId,
          title: input.title.trim(),
          departmentId: input.departmentId,
          owner: input.owner?.trim() || dept.departmentName,
          dueAt: input.dueAt ?? grievance.dueAt,
          status: initialStatus,
          required: input.required ?? true,
          dependsOnTaskIds: uniqueDeps,
          at,
        })

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId: caller.requestId,
          runId: null,
          targetId: grievanceId,
          actor: caller.principal.profile.role,
          actorId: callerId,
          action: 'task.create',
          model: null,
          tool: null,
          confidence: null,
          policyVersion: grievance.policyVersion,
          reason: null,
          decisionSummary: sanitizeAuditSummary(
            `Created ${initialStatus} task "${created.title}" for ${created.departmentId} (deps: ${uniqueDeps.length})`,
          ),
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toTaskDto(created)
        await tx.saveIdempotency({
          scope,
          callerId,
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 201,
          responseBody: dto,
        })
        return dto
      })
    },

    async updateTaskStatus(
      caller: HumanCaller,
      taskId: string,
      input: {
        readonly status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED'
        readonly progressNote?: string | undefined
        readonly expectedVersion: number
        readonly idempotencyKey: string
      },
    ): Promise<DepartmentTask> {
      assertStaff(caller)
      const callerId = caller.principal.profile.userId
      const scope = `task_status:${taskId}`

      return store.withTransaction(async tx => {
        const idem = await checkIdem<DepartmentTask>(tx, scope, callerId, input.idempotencyKey, input)
        if (idem.hit) return departmentTaskSchema.parse(idem.value)

        const task = await tx.getTaskForUpdate(taskId)
        if (!task) throw new DomainError('NOT_FOUND', 'Department task not found')
        const grievance = await tx.getGrievance(task.grievanceId)
        if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
        assertTaskAccess(caller, grievance, task.departmentId)

        if (task.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale task version')
        }
        if (task.status === 'BLOCKED') {
          throw new DomainError('CONFLICT', 'Cannot update blocked task until all dependencies complete')
        }
        if (task.status === 'LOOP_INTERVENTION' && caller.principal.profile.role !== 'admin') {
          throw new DomainError('CONFLICT', 'Task is under senior loop intervention; requires admin/senior resolution')
        }

        const allTasks = await tx.listTasksByGrievance(task.grievanceId)
        const byId = new Map(allTasks.map(t => [t.taskId, t]))

        if (input.status === 'COMPLETED') {
          const incompleteDeps = task.dependsOnTaskIds.filter(depId => byId.get(depId)?.status !== 'COMPLETED')
          if (incompleteDeps.length > 0) {
            throw new DomainError('CONFLICT', 'Cannot complete task before its dependencies are completed')
          }
        }

        const at = now().toISOString()
        const updated = await tx.updateTaskVersioned(taskId, task.version, {
          status: input.status,
          ...(input.progressNote !== undefined ? { progressNote: input.progressNote.trim() } : {}),
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent task update conflict')

        // Automatically unblock eligible dependent tasks when a task completes.
        if (input.status === 'COMPLETED') {
          byId.set(updated.taskId, updated)
          for (const candidate of allTasks) {
            if (candidate.status === 'BLOCKED' && candidate.dependsOnTaskIds.includes(taskId)) {
              const allDepsDone = candidate.dependsOnTaskIds.every(depId => byId.get(depId)?.status === 'COMPLETED')
              if (allDepsDone) {
                const unblocked = await tx.updateTaskVersioned(candidate.taskId, candidate.version, {
                  status: 'OPEN',
                  updatedAt: at,
                })
                if (unblocked) {
                  byId.set(unblocked.taskId, unblocked)
                  await tx.insertAuditLog({
                    eventId: randomUUID(),
                    requestId: caller.requestId,
                    runId: null,
                    targetId: task.grievanceId,
                    actor: 'AI_SYSTEM',
                    actorId: 'AI_SYSTEM',
                    action: 'task.auto_unblock',
                    model: null,
                    tool: null,
                    confidence: null,
                    policyVersion: grievance.policyVersion,
                    reason: null,
                    decisionSummary: sanitizeAuditSummary(
                      `Automatically unblocked task "${unblocked.title}" after dependency ${taskId} completed`,
                    ),
                    outcome: 'SUCCEEDED',
                    at,
                  })
                }
              }
            }
          }
        }

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId: caller.requestId,
          runId: null,
          targetId: task.grievanceId,
          actor: caller.principal.profile.role,
          actorId: callerId,
          action: 'task.status_update',
          model: null,
          tool: null,
          confidence: null,
          policyVersion: grievance.policyVersion,
          reason: null,
          decisionSummary: sanitizeAuditSummary(
            `Task "${updated.title}" transitioned ${task.status} -> ${updated.status}`,
          ),
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toTaskDto(updated)
        await tx.saveIdempotency({
          scope,
          callerId,
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async transferTask(
      caller: DomainCaller,
      taskId: string,
      input: {
        readonly toDepartmentId: string
        readonly toOwner?: string | undefined
        readonly reason: string
        readonly progressNote?: string | undefined
        readonly expectedVersion: number
        readonly idempotencyKey: string
      },
    ): Promise<DepartmentTask> {
      if (caller.kind === 'human') assertStaff(caller)
      const cId = caller.kind === 'system' ? 'AI_SYSTEM' : caller.principal.profile.userId
      const scope = `task_transfer:${taskId}`

      const toDept = await policies.getDepartmentById(input.toDepartmentId)
      if (!toDept) {
        throw new DomainError('VALIDATION', `Unknown target departmentId: ${input.toDepartmentId}`)
      }

      return store.withTransaction(async tx => {
        const idem = await checkIdem<DepartmentTask>(tx, scope, cId, input.idempotencyKey, input)
        if (idem.hit) return departmentTaskSchema.parse(idem.value)

        const task = await tx.getTaskForUpdate(taskId)
        if (!task) throw new DomainError('NOT_FOUND', 'Department task not found')
        const grievance = await tx.getGrievance(task.grievanceId)
        if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
        if (caller.kind === 'human') {
          assertTaskAccess(caller, grievance, task.departmentId)
        }

        if (task.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale task version')
        }
        if (task.status === 'COMPLETED') {
          throw new DomainError('CONFLICT', 'Cannot transfer a completed task')
        }
        if (task.departmentId === input.toDepartmentId) {
          throw new DomainError('VALIDATION', 'Target department must differ from current department')
        }

        const effectiveNote = (input.progressNote ?? task.progressNote ?? '').trim()
        const progressHash = sha256Text(effectiveNote)

        // Detect unchanged A -> B -> A transfer using progress history:
        // If toDepartmentId was previously visited in the transfer history with the same progressHash,
        // stop the loop, preserve the transfer event, and alert/assign a responsible senior officer.
        const priorVisit = [...task.transfers]
          .reverse()
          .find(tr => tr.fromDepartmentId === input.toDepartmentId)
        const loopDetected = Boolean(priorVisit && priorVisit.progressHash === progressHash)

        const at = now().toISOString()
        const transferId = randomUUID()
        const actorRole =
          caller.kind === 'system'
            ? ('AI_SYSTEM' as const)
            : caller.principal.profile.role === 'admin'
              ? ('admin' as const)
              : ('officer' as const)

        await tx.insertTaskTransfer({
          transferId,
          taskId,
          fromDepartmentId: task.departmentId,
          toDepartmentId: input.toDepartmentId,
          reason: input.reason.trim(),
          progressNote: effectiveNote || null,
          progressHash,
          actorRole,
          actorId: cId,
          loopDetected,
          createdAt: at,
        })

        const updated = await tx.updateTaskVersioned(taskId, task.version, {
          ...(loopDetected
            ? {
                status: 'LOOP_INTERVENTION' as const,
                owner: 'Senior Officer (Loop Intervention)',
                loopDetected: true,
                loopSeniorAlerted: true,
              }
            : {
                departmentId: input.toDepartmentId,
                owner: input.toOwner?.trim() || toDept.departmentName,
                progressNote: effectiveNote || task.progressNote,
              }),
          updatedAt: at,
        })
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent task transfer conflict')

        if (loopDetected) {
          if (!(await tx.hasOpenReview(task.grievanceId))) {
            await tx.insertReview({
              reviewId: randomUUID(),
              grievanceId: task.grievanceId,
              reason: 'CONFLICTING_EVIDENCE',
              at,
            })
          }
          await tx.insertAuditLog({
            eventId: randomUUID(),
            requestId: caller.requestId,
            runId: null,
            targetId: task.grievanceId,
            actor: 'AI_SYSTEM',
            actorId: 'AI_SYSTEM',
            action: 'task.loop_intervention',
            model: null,
            tool: null,
            confidence: null,
            policyVersion: grievance.policyVersion,
            reason: 'CONFLICTING_EVIDENCE',
            decisionSummary: sanitizeAuditSummary(
              `Stopped unchanged A->B->A hand-off loop on task "${task.title}" (${task.departmentId} -> ${input.toDepartmentId}); alerted senior officer`,
            ),
            outcome: 'REVIEW',
            at,
          })
        } else {
          await tx.insertAuditLog({
            eventId: randomUUID(),
            requestId: caller.requestId,
            runId: null,
            targetId: task.grievanceId,
            actor: actorRole,
            actorId: cId,
            action: 'task.transfer',
            model: null,
            tool: null,
            confidence: null,
            policyVersion: grievance.policyVersion,
            reason: null,
            decisionSummary: sanitizeAuditSummary(
              `Transferred task "${task.title}" ${task.departmentId} -> ${input.toDepartmentId}: ${input.reason.trim()}`,
            ),
            outcome: 'SUCCEEDED',
            at,
          })
        }

        const refreshed = await tx.getTaskForUpdate(taskId)
        const dto = toTaskDto(refreshed ?? updated)
        await tx.saveIdempotency({
          scope,
          callerId: cId,
          idempotencyKey: input.idempotencyKey,
          requestHash: idem.requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },
  }
}

export type TasksService = ReturnType<typeof createTasksService>
