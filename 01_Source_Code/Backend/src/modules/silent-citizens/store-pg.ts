import type { Pool } from 'pg'
import type { SilentReminder } from '@nivaran/contracts'
import type { GrievancePriority, GrievanceStatus } from '../grievances/index.js'
import type { SilentCitizenStore } from './types.js'

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export function createPgSilentCitizenStore(pool: Pool): SilentCitizenStore {
  return {
    async findSilentCandidates(cutoffIso, limit) {
      const res = await pool.query<{
        grievance_id: string
        reference: string
        citizen_id: string
        department_id: string | null
        status: GrievanceStatus
        priority: GrievancePriority
        current_resolution_version: number | null
        updated_at: Date | string
      }>(
        `SELECT g.grievance_id, g.reference, g.citizen_id, g.department_id,
                g.status, g.priority, g.current_resolution_version, g.updated_at
         FROM public.grievances g
         WHERE g.status = 'RESOLVED'
           AND g.updated_at <= $1::timestamptz
           AND NOT EXISTS (
             SELECT 1 FROM public.grievance_feedback f
             WHERE f.grievance_id = g.grievance_id
               AND f.resolution_version = g.current_resolution_version
           )
         ORDER BY g.updated_at ASC
         LIMIT $2`,
        [cutoffIso, limit],
      )
      return res.rows.map(r => ({
        grievanceId: r.grievance_id,
        reference: r.reference,
        citizenId: r.citizen_id,
        departmentId: r.department_id,
        status: r.status,
        priority: r.priority,
        resolutionVersion: r.current_resolution_version,
        updatedAt: toIso(r.updated_at),
      }))
    },

    async hasReminder(grievanceId, resolutionVersion) {
      const res = await pool.query(
        `SELECT 1 FROM public.silent_citizen_reminders
         WHERE grievance_id = $1 AND resolution_version IS NOT DISTINCT FROM $2
         LIMIT 1`,
        [grievanceId, resolutionVersion],
      )
      return (res.rowCount ?? 0) > 0
    },

    async insertReminder(input) {
      const res = await pool.query<{
        reminder_id: string
        grievance_id: string
        resolution_version: number | null
        silent_hours: number
        urgent_human_flag: boolean
        created_at: Date | string
        acknowledged_at: Date | string | null
      }>(
        `INSERT INTO public.silent_citizen_reminders (
           reminder_id, grievance_id, citizen_id, resolution_version,
           silent_hours, urgent_human_flag, silence_never_implies_agreement, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,true,$7)
         ON CONFLICT (grievance_id, resolution_version) DO NOTHING
         RETURNING reminder_id, grievance_id, resolution_version, silent_hours,
                   urgent_human_flag, created_at, acknowledged_at`,
        [
          input.reminderId,
          input.grievanceId,
          input.citizenId,
          input.resolutionVersion,
          input.silentHours,
          input.urgentHumanFlag,
          input.createdAt,
        ],
      )
      const row = res.rows[0]
      if (!row) return null
      const gRes = await pool.query<{
        reference: string
        status: GrievanceStatus
        priority: GrievancePriority
        department_id: string | null
      }>(
        `SELECT reference, status, priority, department_id FROM public.grievances WHERE grievance_id = $1`,
        [row.grievance_id],
      )
      const g = gRes.rows[0]
      return {
        reminderId: row.reminder_id,
        grievanceId: row.grievance_id,
        reference: g?.reference ?? 'NV-000000',
        status: g?.status ?? 'RESOLVED',
        priority: g?.priority ?? 'MEDIUM',
        departmentId: g?.department_id ?? null,
        resolutionVersion: row.resolution_version,
        silentHours: row.silent_hours,
        urgentHumanFlag: row.urgent_human_flag,
        silenceNeverImpliesAgreement: true,
        createdAt: toIso(row.created_at),
        acknowledgedAt: row.acknowledged_at ? toIso(row.acknowledged_at) : null,
      }
    },

    async listReminders({ citizenId, departmentId, limit }) {
      const params: unknown[] = []
      const where: string[] = []
      if (citizenId) {
        params.push(citizenId)
        where.push(`r.citizen_id = $${params.length}`)
      }
      if (departmentId) {
        params.push(departmentId)
        where.push(`g.department_id = $${params.length}`)
      }
      params.push(limit)
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      const res = await pool.query<{
        reminder_id: string
        grievance_id: string
        reference: string
        status: GrievanceStatus
        priority: GrievancePriority
        department_id: string | null
        resolution_version: number | null
        silent_hours: number
        urgent_human_flag: boolean
        created_at: Date | string
        acknowledged_at: Date | string | null
      }>(
        `SELECT r.reminder_id, r.grievance_id, g.reference, g.status, g.priority,
                g.department_id, r.resolution_version, r.silent_hours,
                r.urgent_human_flag, r.created_at, r.acknowledged_at
         FROM public.silent_citizen_reminders r
         INNER JOIN public.grievances g ON g.grievance_id = r.grievance_id
         ${whereSql}
         ORDER BY r.urgent_human_flag DESC, r.created_at DESC
         LIMIT $${params.length}`,
        params,
      )
      return res.rows.map((r): SilentReminder => ({
        reminderId: r.reminder_id,
        grievanceId: r.grievance_id,
        reference: r.reference,
        status: r.status,
        priority: r.priority,
        departmentId: r.department_id,
        resolutionVersion: r.resolution_version,
        silentHours: r.silent_hours,
        urgentHumanFlag: r.urgent_human_flag,
        silenceNeverImpliesAgreement: true,
        createdAt: toIso(r.created_at),
        acknowledgedAt: r.acknowledged_at ? toIso(r.acknowledged_at) : null,
      }))
    },
  }
}
