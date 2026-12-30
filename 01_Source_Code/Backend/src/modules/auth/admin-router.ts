import { randomUUID } from 'node:crypto'
import { Router, type Response } from 'express'
import type { Pool } from 'pg'
import {
  errorEnvelope,
  errorStatus,
  id as uuidSchema,
  routes,
  type DepartmentOverviewRecord,
  type EmployeeRecord,
  type ErrorCode,
} from '@nivaran/contracts'
import type { PolicyRepository } from '../policy/index.js'
import { AuthAuthorizationError, type ProfileRepository, type StaffDirectoryEntry } from './repository.js'
import { requireAuth } from './middleware.js'
import type { AuthService } from './supabase-auth.js'

function fail(res: Response, code: ErrorCode, message: string) {
  return res.status(errorStatus[code]).json(errorEnvelope.parse({ error: { code, message, requestId: res.locals.requestId } }))
}

export type AdminStaffRouterDeps = {
  readonly auth: AuthService
  readonly profiles: ProfileRepository
  readonly policies: PolicyRepository
  readonly db?: Pool | undefined
  readonly inviteUserByEmail?: ((email: string) => Promise<{ userId: string }>) | undefined
}

async function queryDepartmentMetrics(db: Pool): Promise<{
  grievanceCounts: Map<string, number>
  taskCounts: Map<string, number>
  slaRiskCounts: Map<string, number>
  escalatedCounts: Map<string, number>
  staffCountsByUser: Map<string, { assigned: number; escalated: number }>
  serviceScopes: Map<string, string>
}> {
  const grievanceCounts = new Map<string, number>()
  const taskCounts = new Map<string, number>()
  const slaRiskCounts = new Map<string, number>()
  const escalatedCounts = new Map<string, number>()
  const staffCountsByUser = new Map<string, { assigned: number; escalated: number }>()
  const serviceScopes = new Map<string, string>()

  const safeQuery = async <T extends Record<string, unknown>>(sql: string): Promise<T[]> => {
    try {
      const r = await db.query<T>(sql)
      return r.rows
    } catch {
      return []
    }
  }

  const [grvRows, taskRows, slaRows, escRows, userGrvRows, scopeRows] = await Promise.all([
    safeQuery<{ department_id: string; c: number }>(
      `SELECT department_id, count(*)::int AS c
       FROM public.grievances
       WHERE department_id IS NOT NULL AND status <> 'CLOSED'
       GROUP BY department_id`,
    ),
    safeQuery<{ department_id: string; c: number }>(
      `SELECT department_id, count(*)::int AS c
       FROM public.department_tasks
       WHERE status IN ('OPEN', 'BLOCKED', 'IN_PROGRESS', 'LOOP_INTERVENTION')
       GROUP BY department_id`,
    ),
    safeQuery<{ department_id: string; c: number }>(
      `SELECT g.department_id, count(*)::int AS c
       FROM public.sla_alerts a
       JOIN public.grievances g ON g.grievance_id = a.grievance_id
       WHERE g.department_id IS NOT NULL AND a.status = 'OPEN'
       GROUP BY g.department_id`,
    ),
    safeQuery<{ department_id: string; c: number }>(
      `SELECT g.department_id, count(*)::int AS c
       FROM public.grievance_escalations e
       JOIN public.grievances g ON g.grievance_id = e.grievance_id
       WHERE g.department_id IS NOT NULL
         AND g.status <> 'CLOSED'
         AND (e.current_level IN ('SUPERVISOR', 'SENIOR_OFFICER') OR e.requires_human_intervention = true)
       GROUP BY g.department_id`,
    ),
    safeQuery<{ assigned_officer_id: string; assigned: number; escalated: number }>(
      `SELECT g.assigned_officer_id,
              count(*) FILTER (WHERE g.status <> 'CLOSED')::int AS assigned,
              count(*) FILTER (
                WHERE g.status <> 'CLOSED'
                  AND COALESCE(e.current_level, 'DUTY_OFFICER') IN ('SUPERVISOR', 'SENIOR_OFFICER')
              )::int AS escalated
       FROM public.grievances g
       LEFT JOIN public.grievance_escalations e ON e.grievance_id = g.grievance_id
       WHERE g.assigned_officer_id IS NOT NULL
       GROUP BY g.assigned_officer_id`,
    ),
    safeQuery<{ department_id: string; service_scope: string }>(
      `SELECT d.department_id, d.service_scope
       FROM nivaran_source.departments d`,
    ),
  ])

  for (const r of grvRows) grievanceCounts.set(r.department_id, r.c)
  for (const r of taskRows) taskCounts.set(r.department_id, r.c)
  for (const r of slaRows) slaRiskCounts.set(r.department_id, r.c)
  for (const r of escRows) escalatedCounts.set(r.department_id, r.c)
  for (const r of userGrvRows) {
    staffCountsByUser.set(r.assigned_officer_id, { assigned: r.assigned, escalated: r.escalated })
  }
  for (const r of scopeRows) serviceScopes.set(r.department_id, r.service_scope)

  return { grievanceCounts, taskCounts, slaRiskCounts, escalatedCounts, staffCountsByUser, serviceScopes }
}

function toEmployeeDto(
  entry: StaffDirectoryEntry,
  counts?: { assigned: number; escalated: number },
): EmployeeRecord {
  return {
    userId: entry.userId,
    displayName: entry.displayName ?? null,
    role: entry.role as 'officer' | 'admin',
    departmentId: entry.departmentId,
    operationalLevel: entry.operationalLevel ?? (entry.role === 'admin' ? 'SENIOR_OFFICER' : 'DUTY_OFFICER'),
    canReviewUnassigned: entry.canReviewUnassigned,
    canAccessProtectedIdentity: entry.canAccessProtectedIdentity,
    active: entry.active,
    preferredLanguage: entry.preferredLanguage,
    provisionedBy: entry.provisionedBy,
    assignedGrievanceCount: counts?.assigned ?? 0,
    escalatedCount: counts?.escalated ?? 0,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }
}

async function recordStaffAudit(
  db: Pool | undefined,
  params: {
    requestId: string
    actorId: string
    targetId: string
    action: 'staff.provision' | 'staff.update'
    summary: string
  },
) {
  if (!db) return
  try {
    await db.query(
      `INSERT INTO public.audit_logs (
         event_id, request_id, run_id, target_id, actor, actor_id, action,
         model, tool, confidence, policy_version, reason, decision_summary, outcome, at
       )
       VALUES ($1, $2, NULL, $3, 'admin', $4, $5, NULL, NULL, NULL, NULL, NULL, $6, 'SUCCEEDED', transaction_timestamp())`,
      [randomUUID(), params.requestId, params.targetId, params.actorId, params.action, params.summary],
    )
  } catch {
    // Best-effort audit insert if DB schema doesn't allow or isn't initialized in unit test
  }
}

export function createAdminStaffRouter({
  auth,
  profiles,
  policies,
  db,
  inviteUserByEmail,
}: AdminStaffRouterDeps) {
  const router = Router()

  router.get(routes.adminEmployees.path, requireAuth(auth), async (req, res) => {
    const principal = res.locals.principal
    if (!principal.profile.active || principal.profile.role !== 'admin') {
      return fail(res, 'FORBIDDEN', 'Administrator authorization required')
    }
    const query = routes.adminEmployees.input.safeParse(req.query)
    if (!query.success) return fail(res, 'VALIDATION', 'Invalid employee query parameters')
    if (!profiles.listStaffProfiles) {
      return fail(res, 'DEPENDENCY_UNAVAILABLE', 'Employee directory unavailable')
    }

    const entries = await profiles.listStaffProfiles()
    const metrics = db ? await queryDepartmentMetrics(db) : null
    const searchLower = query.data.search?.toLowerCase() ?? ''

    const filtered = entries
      .filter(e => {
        if (query.data.departmentId && e.departmentId !== query.data.departmentId) return false
        const lvl = e.operationalLevel ?? (e.role === 'admin' ? 'SENIOR_OFFICER' : 'DUTY_OFFICER')
        if (query.data.operationalLevel && lvl !== query.data.operationalLevel) return false
        if (query.data.active === 'true' && !e.active) return false
        if (query.data.active === 'false' && e.active) return false
        if (searchLower) {
          const hay = `${e.displayName ?? ''} ${e.userId} ${e.departmentId ?? ''} ${lvl}`.toLowerCase()
          if (!hay.includes(searchLower)) return false
        }
        return true
      })
      .slice(0, query.data.limit)
      .map(e => toEmployeeDto(e, metrics?.staffCountsByUser.get(e.userId)))

    res.json(routes.adminEmployees.response.parse({ data: filtered }))
  })

  router.post(routes.adminProvisionEmployee.path, requireAuth(auth), async (req, res) => {
    const principal = res.locals.principal
    if (!principal.profile.active || principal.profile.role !== 'admin') {
      return fail(res, 'FORBIDDEN', 'Administrator authorization required')
    }
    const body = routes.adminProvisionEmployee.input.safeParse(req.body)
    if (!body.success) return fail(res, 'VALIDATION', 'Invalid employee provisioning payload')

    let targetUserId = body.data.userId
    if (!targetUserId) {
      if (!body.data.email) {
        return fail(res, 'VALIDATION', 'Provide an existing Supabase Auth userId UUID (or email if admin invitations are configured)')
      }
      if (!inviteUserByEmail) {
        return fail(
          res,
          'VALIDATION',
          'Email invitation requires SUPABASE_SERVICE_ROLE_KEY. Supply an existing Supabase Auth userId UUID instead.',
        )
      }
      const invited = await inviteUserByEmail(body.data.email)
      targetUserId = invited.userId
    }

    try {
      const saved = await profiles.provisionStaff(principal, {
        userId: targetUserId,
        role: body.data.role,
        departmentId: body.data.departmentId ?? null,
        operationalLevel: body.data.operationalLevel,
        displayName: body.data.displayName ?? null,
        canReviewUnassigned: body.data.canReviewUnassigned,
        canAccessProtectedIdentity: body.data.canAccessProtectedIdentity,
        preferredLanguage: body.data.preferredLanguage,
      })

      await recordStaffAudit(db, {
        requestId: res.locals.requestId,
        actorId: principal.profile.userId,
        targetId: saved.userId,
        action: 'staff.provision',
        summary: `Provisioned ${saved.role} (${saved.operationalLevel ?? 'DUTY_OFFICER'}) in ${saved.departmentId ?? 'CENTRAL'}`,
      })

      const dto: EmployeeRecord = {
        userId: saved.userId,
        displayName: saved.displayName ?? null,
        role: saved.role as 'officer' | 'admin',
        departmentId: saved.departmentId,
        operationalLevel: saved.operationalLevel ?? (saved.role === 'admin' ? 'SENIOR_OFFICER' : 'DUTY_OFFICER'),
        canReviewUnassigned: saved.canReviewUnassigned,
        canAccessProtectedIdentity: saved.canAccessProtectedIdentity,
        active: saved.active,
        preferredLanguage: saved.preferredLanguage,
        provisionedBy: principal.profile.userId,
        assignedGrievanceCount: 0,
        escalatedCount: 0,
        createdAt: null,
        updatedAt: null,
      }
      res.status(201).json(routes.adminProvisionEmployee.response.parse({ data: dto }))
    } catch (error) {
      if (error instanceof AuthAuthorizationError) {
        return fail(res, error.code, error.message)
      }
      return fail(res, 'INTERNAL', 'Unable to provision staff profile')
    }
  })

  router.patch(routes.adminUpdateEmployee.path, requireAuth(auth), async (req, res) => {
    const principal = res.locals.principal
    if (!principal.profile.active || principal.profile.role !== 'admin') {
      return fail(res, 'FORBIDDEN', 'Administrator authorization required')
    }
    const userId = uuidSchema.safeParse(req.params.userId)
    if (!userId.success) return fail(res, 'VALIDATION', 'Invalid userId')
    const body = routes.adminUpdateEmployee.input.safeParse(req.body)
    if (!body.success) return fail(res, 'VALIDATION', 'Invalid employee update payload')
    if (!profiles.updateStaffProfile) {
      return fail(res, 'DEPENDENCY_UNAVAILABLE', 'Employee management unavailable')
    }

    try {
      const updated = await profiles.updateStaffProfile(principal, userId.data, {
        ...(body.data.displayName !== undefined ? { displayName: body.data.displayName } : {}),
        ...(body.data.departmentId !== undefined ? { departmentId: body.data.departmentId } : {}),
        ...(body.data.operationalLevel !== undefined ? { operationalLevel: body.data.operationalLevel } : {}),
        ...(body.data.canReviewUnassigned !== undefined ? { canReviewUnassigned: body.data.canReviewUnassigned } : {}),
        ...(body.data.canAccessProtectedIdentity !== undefined
          ? { canAccessProtectedIdentity: body.data.canAccessProtectedIdentity }
          : {}),
        ...(body.data.active !== undefined ? { active: body.data.active } : {}),
        ...(body.data.preferredLanguage !== undefined ? { preferredLanguage: body.data.preferredLanguage } : {}),
      })

      await recordStaffAudit(db, {
        requestId: res.locals.requestId,
        actorId: principal.profile.userId,
        targetId: updated.userId,
        action: 'staff.update',
        summary: `Updated ${updated.role} (${updated.operationalLevel ?? 'DUTY_OFFICER'}, dept=${updated.departmentId ?? 'CENTRAL'}, active=${updated.active})`,
      })

      const metrics = db ? await queryDepartmentMetrics(db) : null
      res.json(
        routes.adminUpdateEmployee.response.parse({
          data: toEmployeeDto(updated, metrics?.staffCountsByUser.get(updated.userId)),
        }),
      )
    } catch (error) {
      if (error instanceof AuthAuthorizationError) {
        return fail(res, error.code, error.message)
      }
      return fail(res, 'INTERNAL', 'Unable to update staff profile')
    }
  })

  router.get(routes.adminDepartments.path, requireAuth(auth), async (_req, res) => {
    const principal = res.locals.principal
    if (!principal.profile.active || principal.profile.role !== 'admin') {
      return fail(res, 'FORBIDDEN', 'Administrator authorization required')
    }

    const depts = await policies.listDepartments({ limit: 200 })
    const staff = profiles.listStaffProfiles ? await profiles.listStaffProfiles() : []
    const metrics = db ? await queryDepartmentMetrics(db) : null

    const records: DepartmentOverviewRecord[] = depts.items.map(dept => {
      const deptStaff = staff.filter(s => s.role === 'officer' && s.departmentId === dept.departmentId && s.active)
      const pickLevel = (lvl: 'DUTY_OFFICER' | 'SUPERVISOR' | 'SENIOR_OFFICER') => {
        const found = deptStaff.find(s => (s.operationalLevel ?? 'DUTY_OFFICER') === lvl)
        return found
          ? {
              userId: found.userId,
              displayName: found.displayName ?? null,
              operationalLevel: lvl,
              active: found.active,
            }
          : null
      }
      return {
        departmentId: dept.departmentId,
        departmentName: dept.departmentName,
        serviceScope: metrics?.serviceScopes.get(dept.departmentId) ?? dept.departmentName,
        activeGrievances: metrics?.grievanceCounts.get(dept.departmentId) ?? 0,
        pendingTasks: metrics?.taskCounts.get(dept.departmentId) ?? 0,
        slaRisks: metrics?.slaRiskCounts.get(dept.departmentId) ?? 0,
        escalatedGrievances: metrics?.escalatedCounts.get(dept.departmentId) ?? 0,
        assignedEmployees: deptStaff.length,
        dutyOfficer: pickLevel('DUTY_OFFICER'),
        supervisor: pickLevel('SUPERVISOR'),
        seniorOfficer: pickLevel('SENIOR_OFFICER'),
      }
    })

    res.json(routes.adminDepartments.response.parse({ data: records }))
  })

  return router
}
