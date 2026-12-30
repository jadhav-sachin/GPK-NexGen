import { randomUUID } from 'node:crypto'
import type { GoogleGenAI } from '@google/genai'
import {
  preventiveRecommendation,
  recurringHotspot,
  type AnalyzeHotspotsInput,
  type HotspotCitation,
  type PreventiveRecommendation,
  type RecurringHotspot,
  type ReviewRecommendationInput,
} from '@nivaran/contracts'
import type { HumanCaller } from '../grievances/index.js'
import { normalizeBroadLocation } from '../incidents/index.js'
import { DomainError, decodeTimeCursor } from '../policy/index.js'
import {
  classifyPattern,
  generateHotspotInsights,
  partitionIntoIncidentEpisodes,
} from './analyzer.js'
import type { HotspotSourceGrievance, HotspotStore } from './types.js'

const MAX_LIST_LIMIT = 100

function assertStaffCaller(caller: HumanCaller): void {
  const role = caller.principal.profile.role
  if (role !== 'officer' && role !== 'admin') {
    throw new DomainError('FORBIDDEN', 'Only authorized staff can access hotspot analysis')
  }
}

function assertDepartmentScope(caller: HumanCaller, departmentId: string | null): void {
  if (caller.principal.profile.role === 'admin') return
  const officerDept = caller.principal.profile.departmentId
  if (!officerDept || departmentId !== officerDept) {
    throw new DomainError('FORBIDDEN', 'Not authorized for this department hotspot')
  }
}

export function createHotspotService(deps: {
  readonly store: HotspotStore
  readonly gemini?: GoogleGenAI | undefined
  readonly geminiModel?: string | undefined
  readonly now?: () => Date
}) {
  const { store, gemini, geminiModel } = deps
  const now = deps.now ?? (() => new Date())
  const decisionIdempotency = new Map<string, PreventiveRecommendation>()

  return {
    async listHotspots(
      caller: HumanCaller,
      options?: { readonly cursor?: string | undefined; readonly limit?: number | undefined },
    ): Promise<{ readonly items: RecurringHotspot[]; readonly nextCursor: string | null }> {
      assertStaffCaller(caller)
      const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, options?.limit ?? 20))
      const decoded = options?.cursor ? decodeTimeCursor(options.cursor) : null
      if (options?.cursor && !decoded) {
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }
      if (caller.principal.profile.role === 'officer' && !caller.principal.profile.departmentId) {
        return { items: [], nextCursor: null }
      }
      const departmentId =
        caller.principal.profile.role === 'officer'
          ? caller.principal.profile.departmentId
          : undefined
      return store.listHotspots({ departmentId, cursor: decoded, limit })
    },

    async analyzeHotspots(
      caller: HumanCaller,
      input: AnalyzeHotspotsInput = {},
    ): Promise<RecurringHotspot[]> {
      assertStaffCaller(caller)
      if (caller.principal.profile.role === 'officer' && !caller.principal.profile.departmentId) {
        return []
      }
      const recurrenceWindowDays = input.recurrenceWindowDays ?? 180
      const duplicateWindowDays = input.duplicateWindowDays ?? 7
      if (recurrenceWindowDays < duplicateWindowDays) {
        throw new DomainError('VALIDATION', 'recurrenceWindowDays must be >= duplicateWindowDays')
      }

      const nowDate = now()
      const sinceIso = new Date(
        nowDate.getTime() - recurrenceWindowDays * 24 * 60 * 60 * 1000,
      ).toISOString()

      const departmentId =
        caller.principal.profile.role === 'officer'
          ? caller.principal.profile.departmentId
          : undefined

      const grievances = await store.listOperationalGrievances({
        departmentId,
        sinceIso,
        limit: 500,
      })

      const buckets = new Map<
        string,
        {
          categoryId: string | null
          departmentId: string | null
          normalizedLocation: string
          displayLocation: string
          items: HotspotSourceGrievance[]
        }
      >()

      for (const g of grievances) {
        const normLoc = normalizeBroadLocation(g.broadLocation)
        if (!normLoc) continue
        const key = `${g.categoryId ?? 'NONE'}::${normLoc}`
        const existing = buckets.get(key)
        if (existing) {
          existing.items.push(g)
        } else {
          buckets.set(key, {
            categoryId: g.categoryId,
            departmentId: g.departmentId,
            normalizedLocation: normLoc,
            displayLocation: g.broadLocation!.trim(),
            items: [g],
          })
        }
      }

      const results: RecurringHotspot[] = []
      const analyzedAt = nowDate.toISOString()

      for (const bucket of buckets.values()) {
        if (bucket.items.length < 2) continue
        const sortedAsc = [...bucket.items].sort((a, b) =>
          a.submittedAt.localeCompare(b.submittedAt),
        )
        const episodes = partitionIntoIncidentEpisodes(sortedAsc, duplicateWindowDays)
        const {
          patternType,
          duplicateClusterCount,
          recurrenceCount,
          distinctIncidentCount,
          spanDays,
        } = classifyPattern(episodes)

        const citations: HotspotCitation[] = sortedAsc.slice(0, 50).map(g => ({
          grievanceId: g.grievanceId,
          reference: g.reference,
          broadLocation: g.broadLocation ?? bucket.displayLocation,
          submittedAt: g.submittedAt,
          status: g.status,
          resolvedAt: g.resolvedAt,
        }))

        const distinctionExplanation =
          patternType === 'SIMULTANEOUS_DUPLICATE_CLUSTER'
            ? `All ${citations.length} reports in ${bucket.displayLocation} occurred within a single ${duplicateWindowDays}-day window without an intervening resolution, indicating simultaneous reporting of 1 incident rather than a recurring hotspot.`
            : patternType === 'RECURRING_HOTSPOT'
              ? `Detected ${distinctIncidentCount} separate incidents in ${bucket.displayLocation} spanning ${spanDays} days (separated by prior resolution or >${duplicateWindowDays}d gap), indicating a recurring post-repair hotspot.`
              : `Detected ${distinctIncidentCount} distinct incidents spanning ${spanDays} days alongside ${duplicateClusterCount} simultaneous duplicate cluster(s) in ${bucket.displayLocation}.`

        const insights = await generateHotspotInsights({
          gemini,
          geminiModel,
          broadLocation: bucket.displayLocation,
          categoryId: bucket.categoryId,
          patternType,
          citations,
          spanDays,
          distinctIncidentCount,
        })

        const hotspotId = randomUUID()
        const recommendations: PreventiveRecommendation[] = insights.recommendationDrafts.map(d => ({
          recommendationId: randomUUID(),
          hotspotId,
          title: d.title,
          inspectionScope: d.inspectionScope,
          rationale: d.rationale,
          status: 'PROPOSED',
          reviewedBy: null,
          reviewReason: null,
          reviewedAt: null,
          version: 1,
        }))

        const candidate = recurringHotspot.parse({
          hotspotId,
          categoryId: bucket.categoryId,
          departmentId: bucket.departmentId,
          broadLocation: bucket.displayLocation,
          patternType,
          recurrenceCount,
          duplicateClusterCount,
          distinctIncidentCount,
          spanDays,
          citations,
          distinctionExplanation,
          rootCauseHypotheses: insights.rootCauseHypotheses,
          uncertaintySummary: insights.uncertaintySummary,
          provider: insights.provider,
          recommendations,
          analyzedAt,
        })

        const saved = await store.upsertHotspot(candidate, bucket.normalizedLocation)
        results.push(saved)
      }

      return results.sort((a, b) => b.recurrenceCount - a.recurrenceCount || b.spanDays - a.spanDays)
    },

    async reviewRecommendation(
      caller: HumanCaller,
      recommendationId: string,
      input: ReviewRecommendationInput,
    ): Promise<PreventiveRecommendation> {
      assertStaffCaller(caller)
      const idemKey = `${caller.principal.profile.userId}:${recommendationId}:${input.idempotencyKey}`
      const cached = decisionIdempotency.get(idemKey)
      if (cached) return preventiveRecommendation.parse(cached)

      const found = await store.getRecommendation(recommendationId)
      if (!found) {
        throw new DomainError('NOT_FOUND', 'Preventive recommendation not found')
      }
      assertDepartmentScope(caller, found.departmentId)

      const status = input.decision === 'APPROVE' ? 'APPROVED' : 'DISMISSED'
      const updated = await store.updateRecommendationDecision({
        recommendationId,
        expectedVersion: input.expectedVersion,
        status,
        reviewedBy: caller.principal.profile.userId,
        reviewReason: input.reason,
        reviewedAt: now().toISOString(),
      })
      if (updated === 'NOT_FOUND') {
        throw new DomainError('NOT_FOUND', 'Preventive recommendation not found')
      }
      if (updated === 'CONFLICT') {
        throw new DomainError('CONFLICT', 'Recommendation version mismatch')
      }
      decisionIdempotency.set(idemKey, updated)
      return preventiveRecommendation.parse(updated)
    },
  }
}

export type HotspotService = ReturnType<typeof createHotspotService>
