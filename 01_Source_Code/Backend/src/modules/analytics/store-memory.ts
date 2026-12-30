import type { GrievanceStatus } from '../grievances/index.js'
import type { AnalyticsStore } from './types.js'

export type InMemoryAnalyticsSource = {
  readonly listGrievances: () => ReadonlyArray<{
    readonly status: GrievanceStatus
    readonly departmentId: string | null
    readonly submittedAt: string
  }>
  readonly countOpenReviews?: (departmentId?: string | null) => number
  readonly countActiveAlerts?: (departmentId?: string | null) => number
  readonly countIncidents?: (departmentId?: string | null) => number
}

export function createInMemoryAnalyticsStore(source: InMemoryAnalyticsSource): AnalyticsStore {
  return {
    async getOverview({ from, to, departmentId }) {
      const fromMs = Date.parse(from)
      const toMs = Date.parse(to)
      const filtered = source.listGrievances().filter(g => {
        if (departmentId && g.departmentId !== departmentId) return false
        const ms = Date.parse(g.submittedAt)
        return ms >= fromMs && ms <= toMs
      })
      const byStatus: Partial<Record<GrievanceStatus, number>> = {}
      const deptMap = new Map<string, { departmentId: string | null; count: number }>()
      for (const g of filtered) {
        byStatus[g.status] = (byStatus[g.status] ?? 0) + 1
        if (g.status !== 'CLOSED') {
          const key = g.departmentId ?? '__unassigned__'
          const prev = deptMap.get(key)
          if (prev) prev.count += 1
          else deptMap.set(key, { departmentId: g.departmentId, count: 1 })
        }
      }
      return {
        total: filtered.length,
        byStatus,
        departments: [...deptMap.values()].sort((a, b) => b.count - a.count),
        pendingReviews: source.countOpenReviews ? source.countOpenReviews(departmentId) : 0,
        activeAlerts: source.countActiveAlerts ? source.countActiveAlerts(departmentId) : 0,
        incidents: source.countIncidents ? source.countIncidents(departmentId) : 0,
      }
    },
  }
}
