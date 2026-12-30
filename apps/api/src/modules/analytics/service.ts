import { overview } from '@nivaran/contracts'
import type { HumanCaller } from '../grievances/index.js'
import { DomainError } from '../policy/index.js'
import type { AnalyticWindow, AnalyticsOverview, AnalyticsStore } from './types.js'

export function createAnalyticsService(deps: { readonly store: AnalyticsStore }) {
  return {
    async getOverview(caller: HumanCaller, window: AnalyticWindow): Promise<AnalyticsOverview> {
      const role = caller.principal.profile.role
      if (role !== 'officer' && role !== 'admin') {
        throw new DomainError('FORBIDDEN', 'Staff authorization required for analytics')
      }
      let effectiveDept = window.departmentId ?? null
      if (role === 'officer') {
        const officerDept = caller.principal.profile.departmentId
        if (!officerDept) {
          throw new DomainError('FORBIDDEN', 'Officer department scope is required')
        }
        if (effectiveDept && effectiveDept !== officerDept) {
          throw new DomainError('FORBIDDEN', 'Officers may only view analytics for their own department')
        }
        effectiveDept = officerDept
      }

      const counts = await deps.store.getOverview({
        from: window.from,
        to: window.to,
        departmentId: effectiveDept,
      })

      return overview.parse({
        window,
        total: counts.total,
        byStatus: counts.byStatus,
        departments: counts.departments,
        pendingReviews: counts.pendingReviews,
        activeAlerts: counts.activeAlerts,
        incidents: counts.incidents,
      })
    },
  }
}

export type AnalyticsService = ReturnType<typeof createAnalyticsService>
