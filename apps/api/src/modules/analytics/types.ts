import type { z } from 'zod'
import { analyticWindow, overview } from '@nivaran/contracts'

export type AnalyticWindow = z.infer<typeof analyticWindow>
export type AnalyticsOverview = z.infer<typeof overview>

export interface AnalyticsStore {
  getOverview(input: {
    readonly from: string
    readonly to: string
    readonly departmentId?: string | null | undefined
  }): Promise<Omit<AnalyticsOverview, 'window'> & { readonly window?: AnalyticWindow }>
}
