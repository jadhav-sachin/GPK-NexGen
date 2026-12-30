import type {
  HotspotCitation,
  PreventiveRecommendation,
  RecurringHotspot,
} from '@nivaran/contracts'
import type { GrievanceStatus } from '../grievances/index.js'

export type HotspotSourceGrievance = {
  readonly grievanceId: string
  readonly reference: string
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly broadLocation: string | null
  readonly description: string
  readonly status: GrievanceStatus
  readonly identityHiding: boolean
  readonly submittedAt: string
  readonly updatedAt: string
  readonly resolvedAt: string | null
}

export interface HotspotStore {
  listOperationalGrievances(filter: {
    readonly departmentId?: string | null | undefined
    readonly sinceIso: string
    readonly limit: number
  }): Promise<HotspotSourceGrievance[]>
  upsertHotspot(hotspot: RecurringHotspot, normalizedLocation: string): Promise<RecurringHotspot>
  listHotspots(filter: {
    readonly departmentId?: string | null | undefined
    readonly cursor?: { readonly at: string; readonly id: string } | null
    readonly limit: number
  }): Promise<{ readonly items: RecurringHotspot[]; readonly nextCursor: string | null }>
  getRecommendation(recommendationId: string): Promise<{
    readonly recommendation: PreventiveRecommendation
    readonly departmentId: string | null
  } | null>
  updateRecommendationDecision(input: {
    readonly recommendationId: string
    readonly expectedVersion: number
    readonly status: 'APPROVED' | 'DISMISSED'
    readonly reviewedBy: string
    readonly reviewReason: string
    readonly reviewedAt: string
  }): Promise<PreventiveRecommendation | 'CONFLICT' | 'NOT_FOUND'>
}

export type { HotspotCitation, PreventiveRecommendation, RecurringHotspot }
