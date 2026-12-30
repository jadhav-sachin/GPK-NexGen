import type { PreventiveRecommendation, RecurringHotspot } from '@nivaran/contracts'
import type { HotspotSourceGrievance, HotspotStore } from './types.js'

export function createInMemoryHotspotStore(deps?: {
  readonly listGrievances?: () => HotspotSourceGrievance[]
}): HotspotStore {
  const hotspots = new Map<string, { hotspot: RecurringHotspot; normalizedLocation: string }>()
  const keyIndex = new Map<string, string>()

  return {
    async listOperationalGrievances({ departmentId, sinceIso, limit }) {
      const all = deps?.listGrievances ? deps.listGrievances() : []
      return all
        .filter(g => {
          if (g.identityHiding) return false
          if (departmentId && g.departmentId !== departmentId) return false
          return g.submittedAt >= sinceIso
        })
        .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
        .slice(0, limit)
    },

    async upsertHotspot(hotspot, normalizedLocation) {
      const bucketKey = `${hotspot.categoryId ?? 'NONE'}::${normalizedLocation}`
      const existingId = keyIndex.get(bucketKey)
      if (existingId && existingId !== hotspot.hotspotId) {
        const prev = hotspots.get(existingId)
        const mergedRecs = prev
          ? prev.hotspot.recommendations.filter(r => r.status !== 'PROPOSED').concat(
              hotspot.recommendations.map(r => ({ ...r, hotspotId: existingId })),
            )
          : hotspot.recommendations
        const updated: RecurringHotspot = {
          ...hotspot,
          hotspotId: existingId,
          recommendations: mergedRecs.slice(0, 10),
        }
        hotspots.set(existingId, { hotspot: structuredClone(updated), normalizedLocation })
        return structuredClone(updated)
      }
      keyIndex.set(bucketKey, hotspot.hotspotId)
      hotspots.set(hotspot.hotspotId, { hotspot: structuredClone(hotspot), normalizedLocation })
      return structuredClone(hotspot)
    },

    async listHotspots({ departmentId, cursor, limit }) {
      const sorted = [...hotspots.values()]
        .map(v => v.hotspot)
        .filter(h => (departmentId ? h.departmentId === departmentId : true))
        .sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt) || b.hotspotId.localeCompare(a.hotspotId))
      const filtered = cursor
        ? sorted.filter(
            h =>
              h.analyzedAt < cursor.at ||
              (h.analyzedAt === cursor.at && h.hotspotId < cursor.id),
          )
        : sorted
      const hasMore = filtered.length > limit
      const items = filtered.slice(0, limit).map(h => structuredClone(h))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last
          ? Buffer.from(JSON.stringify({ at: last.analyzedAt, id: last.hotspotId }), 'utf8').toString('base64url')
          : null,
      }
    },

    async getRecommendation(recommendationId) {
      for (const { hotspot } of hotspots.values()) {
        const rec = hotspot.recommendations.find(r => r.recommendationId === recommendationId)
        if (rec) {
          return {
            recommendation: structuredClone(rec),
            departmentId: hotspot.departmentId,
          }
        }
      }
      return null
    },

    async updateRecommendationDecision({
      recommendationId,
      expectedVersion,
      status,
      reviewedBy,
      reviewReason,
      reviewedAt,
    }) {
      for (const entry of hotspots.values()) {
        const idx = entry.hotspot.recommendations.findIndex(r => r.recommendationId === recommendationId)
        if (idx === -1) continue
        const current = entry.hotspot.recommendations[idx]!
        if (current.version !== expectedVersion) return 'CONFLICT'
        const updated: PreventiveRecommendation = {
          ...current,
          status,
          reviewedBy,
          reviewReason,
          reviewedAt,
          version: current.version + 1,
        }
        entry.hotspot.recommendations[idx] = updated
        return structuredClone(updated)
      }
      return 'NOT_FOUND'
    },
  }
}
