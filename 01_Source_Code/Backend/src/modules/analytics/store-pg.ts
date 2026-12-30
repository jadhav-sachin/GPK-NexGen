import type { Pool } from 'pg'
import type { GrievanceStatus } from '../grievances/index.js'
import type { AnalyticsStore } from './types.js'

export function createPgAnalyticsStore(pool: Pool): AnalyticsStore {
  return {
    async getOverview({ from, to, departmentId }) {
      const params: unknown[] = [from, to]
      const deptFilter = departmentId ? `AND g.department_id = $3` : ''
      if (departmentId) params.push(departmentId)

      const [statusRes, deptRes, reviewsRes, alertsRes, incidentsRes] = await Promise.all([
        pool.query<{ status: GrievanceStatus; cnt: string }>(
          `SELECT g.status, COUNT(*)::text AS cnt
           FROM public.grievances g
           WHERE g.submitted_at >= $1::timestamptz
             AND g.submitted_at <= $2::timestamptz
             ${deptFilter}
           GROUP BY g.status`,
          params,
        ),
        pool.query<{ department_id: string | null; cnt: string }>(
          `SELECT g.department_id, COUNT(*)::text AS cnt
           FROM public.grievances g
           WHERE g.submitted_at >= $1::timestamptz
             AND g.submitted_at <= $2::timestamptz
             AND g.status <> 'CLOSED'
             ${deptFilter}
           GROUP BY g.department_id
           ORDER BY COUNT(*) DESC`,
          params,
        ),
        pool.query<{ cnt: string }>(
          departmentId
            ? `SELECT COUNT(*)::text AS cnt
               FROM public.human_reviews hr
               INNER JOIN public.grievances g ON g.grievance_id = hr.grievance_id
               WHERE hr.status = 'OPEN' AND g.department_id = $1`
            : `SELECT COUNT(*)::text AS cnt FROM public.human_reviews WHERE status = 'OPEN'`,
          departmentId ? [departmentId] : [],
        ),
        pool.query<{ cnt: string }>(
          departmentId
            ? `SELECT COUNT(*)::text AS cnt
               FROM public.sla_alerts a
               INNER JOIN public.grievances g ON g.grievance_id = a.grievance_id
               WHERE a.acknowledged_at IS NULL AND g.department_id = $1`
            : `SELECT COUNT(*)::text AS cnt FROM public.sla_alerts WHERE acknowledged_at IS NULL`,
          departmentId ? [departmentId] : [],
        ),
        pool.query<{ cnt: string }>(
          departmentId
            ? `SELECT COUNT(*)::text AS cnt
               FROM public.incidents
               WHERE status IN ('CANDIDATE', 'CONFIRMED') AND department_id = $1`
            : `SELECT COUNT(*)::text AS cnt
               FROM public.incidents
               WHERE status IN ('CANDIDATE', 'CONFIRMED')`,
          departmentId ? [departmentId] : [],
        ),
      ])

      const byStatus: Partial<Record<GrievanceStatus, number>> = {}
      let total = 0
      for (const row of statusRes.rows) {
        const count = Number.parseInt(row.cnt, 10) || 0
        byStatus[row.status] = count
        total += count
      }

      const departments = deptRes.rows.map(r => ({
        departmentId: r.department_id,
        count: Number.parseInt(r.cnt, 10) || 0,
      }))

      return {
        total,
        byStatus,
        departments,
        pendingReviews: Number.parseInt(reviewsRes.rows[0]?.cnt ?? '0', 10) || 0,
        activeAlerts: Number.parseInt(alertsRes.rows[0]?.cnt ?? '0', 10) || 0,
        incidents: Number.parseInt(incidentsRes.rows[0]?.cnt ?? '0', 10) || 0,
      }
    },
  }
}
