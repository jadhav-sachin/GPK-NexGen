import type { Pool } from 'pg'
import type {
  HotspotCitation,
  PreventiveRecommendation,
  RecurringHotspot,
  RootCauseHypothesis,
} from '@nivaran/contracts'
import type { GrievanceStatus } from '../grievances/index.js'
import type { HotspotStore } from './types.js'

type HotspotRow = {
  hotspot_id: string
  category_id: string | null
  department_id: string | null
  normalized_location: string
  broad_location: string
  pattern_type: RecurringHotspot['patternType']
  recurrence_count: number
  duplicate_cluster_count: number
  distinct_incident_count: number
  span_days: number
  citations: HotspotCitation[]
  distinction_explanation: string
  root_cause_hypotheses: RootCauseHypothesis[]
  uncertainty_summary: string
  provider: RecurringHotspot['provider']
  analyzed_at: Date | string
}

type RecommendationRow = {
  recommendation_id: string
  hotspot_id: string
  title: string
  inspection_scope: string
  rationale: string
  status: PreventiveRecommendation['status']
  reviewed_by: string | null
  review_reason: string | null
  reviewed_at: Date | string | null
  version: number
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function mapRec(r: RecommendationRow): PreventiveRecommendation {
  return {
    recommendationId: r.recommendation_id,
    hotspotId: r.hotspot_id,
    title: r.title,
    inspectionScope: r.inspection_scope,
    rationale: r.rationale,
    status: r.status,
    reviewedBy: r.reviewed_by,
    reviewReason: r.review_reason,
    reviewedAt: r.reviewed_at ? toIso(r.reviewed_at) : null,
    version: r.version,
  }
}

function mapHotspot(row: HotspotRow, recs: PreventiveRecommendation[]): RecurringHotspot {
  return {
    hotspotId: row.hotspot_id,
    categoryId: row.category_id,
    departmentId: row.department_id,
    broadLocation: row.broad_location,
    patternType: row.pattern_type,
    recurrenceCount: row.recurrence_count,
    duplicateClusterCount: row.duplicate_cluster_count,
    distinctIncidentCount: row.distinct_incident_count,
    spanDays: row.span_days,
    citations: Array.isArray(row.citations) ? row.citations : [],
    distinctionExplanation: row.distinction_explanation,
    rootCauseHypotheses: Array.isArray(row.root_cause_hypotheses) ? row.root_cause_hypotheses : [],
    uncertaintySummary: row.uncertainty_summary,
    provider: row.provider,
    recommendations: recs,
    analyzedAt: toIso(row.analyzed_at),
  }
}

export function createPgHotspotStore(pool: Pool): HotspotStore {
  return {
    async listOperationalGrievances({ departmentId, sinceIso, limit }) {
      const params: unknown[] = [sinceIso]
      let deptSql = ''
      if (departmentId) {
        params.push(departmentId)
        deptSql = `AND g.department_id = $${params.length}`
      }
      params.push(limit)
      const res = await pool.query<{
        grievance_id: string
        reference: string
        category_id: string | null
        department_id: string | null
        broad_location: string | null
        description: string
        status: GrievanceStatus
        identity_hiding: boolean
        submitted_at: Date | string
        updated_at: Date | string
        resolved_at: Date | string | null
      }>(
        `SELECT g.grievance_id, g.reference, g.category_id, g.department_id,
                g.broad_location, g.description, g.status, g.identity_hiding,
                g.submitted_at, g.updated_at,
                (SELECT MAX(r.created_at) FROM public.grievance_resolutions r WHERE r.grievance_id = g.grievance_id) AS resolved_at
         FROM public.grievances g
         WHERE g.identity_hiding = false
           AND g.broad_location IS NOT NULL
           AND g.submitted_at >= $1::timestamptz
           ${deptSql}
         ORDER BY g.submitted_at ASC
         LIMIT $${params.length}`,
        params,
      )
      return res.rows.map(r => ({
        grievanceId: r.grievance_id,
        reference: r.reference,
        categoryId: r.category_id,
        departmentId: r.department_id,
        broadLocation: r.broad_location,
        description: r.description,
        status: r.status,
        identityHiding: r.identity_hiding,
        submittedAt: toIso(r.submitted_at),
        updatedAt: toIso(r.updated_at),
        resolvedAt: r.resolved_at ? toIso(r.resolved_at) : null,
      }))
    },

    async upsertHotspot(hotspot, normalizedLocation) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const res = await client.query<HotspotRow>(
          `INSERT INTO public.recurring_hotspots (
             hotspot_id, category_id, department_id, normalized_location, broad_location,
             pattern_type, recurrence_count, duplicate_cluster_count, distinct_incident_count,
             span_days, citations, distinction_explanation, root_cause_hypotheses,
             uncertainty_summary, provider, analyzed_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16)
           ON CONFLICT (category_id, normalized_location) DO UPDATE SET
             department_id = EXCLUDED.department_id,
             broad_location = EXCLUDED.broad_location,
             pattern_type = EXCLUDED.pattern_type,
             recurrence_count = EXCLUDED.recurrence_count,
             duplicate_cluster_count = EXCLUDED.duplicate_cluster_count,
             distinct_incident_count = EXCLUDED.distinct_incident_count,
             span_days = EXCLUDED.span_days,
             citations = EXCLUDED.citations,
             distinction_explanation = EXCLUDED.distinction_explanation,
             root_cause_hypotheses = EXCLUDED.root_cause_hypotheses,
             uncertainty_summary = EXCLUDED.uncertainty_summary,
             provider = EXCLUDED.provider,
             analyzed_at = EXCLUDED.analyzed_at
           RETURNING *`,
          [
            hotspot.hotspotId,
            hotspot.categoryId,
            hotspot.departmentId,
            normalizedLocation,
            hotspot.broadLocation,
            hotspot.patternType,
            hotspot.recurrenceCount,
            hotspot.duplicateClusterCount,
            hotspot.distinctIncidentCount,
            hotspot.spanDays,
            JSON.stringify(hotspot.citations),
            hotspot.distinctionExplanation,
            JSON.stringify(hotspot.rootCauseHypotheses),
            hotspot.uncertaintySummary,
            hotspot.provider,
            hotspot.analyzedAt,
          ],
        )
        const savedRow = res.rows[0]!
        // Preserve reviewed recommendations; replace unreviewed PROPOSED ones
        await client.query(
          `DELETE FROM public.hotspot_recommendations
           WHERE hotspot_id = $1 AND status = 'PROPOSED'`,
          [savedRow.hotspot_id],
        )
        for (const rec of hotspot.recommendations) {
          await client.query(
            `INSERT INTO public.hotspot_recommendations (
               recommendation_id, hotspot_id, title, inspection_scope, rationale, status, version
             ) VALUES ($1,$2,$3,$4,$5,'PROPOSED',1)`,
            [rec.recommendationId, savedRow.hotspot_id, rec.title, rec.inspectionScope, rec.rationale],
          )
        }
        const recsRes = await client.query<RecommendationRow>(
          `SELECT * FROM public.hotspot_recommendations WHERE hotspot_id = $1 ORDER BY created_at ASC`,
          [savedRow.hotspot_id],
        )
        await client.query('COMMIT')
        return mapHotspot(savedRow, recsRes.rows.map(mapRec))
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    },

    async listHotspots({ departmentId, cursor, limit }) {
      const params: unknown[] = []
      const where: string[] = []
      if (departmentId) {
        params.push(departmentId)
        where.push(`department_id = $${params.length}`)
      }
      if (cursor) {
        params.push(cursor.at, cursor.id)
        where.push(`(analyzed_at, hotspot_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
      }
      params.push(limit + 1)
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      const res = await pool.query<HotspotRow>(
        `SELECT * FROM public.recurring_hotspots
         ${whereSql}
         ORDER BY analyzed_at DESC, hotspot_id DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = res.rows.length > limit
      const slice = hasMore ? res.rows.slice(0, limit) : res.rows
      const ids = slice.map(r => r.hotspot_id)
      const recsByHotspot = new Map<string, PreventiveRecommendation[]>()
      if (ids.length > 0) {
        const recsRes = await pool.query<RecommendationRow>(
          `SELECT * FROM public.hotspot_recommendations WHERE hotspot_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
          [ids],
        )
        for (const r of recsRes.rows) {
          const list = recsByHotspot.get(r.hotspot_id) ?? []
          list.push(mapRec(r))
          recsByHotspot.set(r.hotspot_id, list)
        }
      }
      const items = slice.map(r => mapHotspot(r, recsByHotspot.get(r.hotspot_id) ?? []))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last
          ? Buffer.from(JSON.stringify({ at: last.analyzedAt, id: last.hotspotId }), 'utf8').toString('base64url')
          : null,
      }
    },

    async getRecommendation(recommendationId) {
      const res = await pool.query<RecommendationRow & { department_id: string | null }>(
        `SELECT r.*, h.department_id
         FROM public.hotspot_recommendations r
         INNER JOIN public.recurring_hotspots h ON h.hotspot_id = r.hotspot_id
         WHERE r.recommendation_id = $1`,
        [recommendationId],
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        recommendation: mapRec(row),
        departmentId: row.department_id,
      }
    },

    async updateRecommendationDecision({
      recommendationId,
      expectedVersion,
      status,
      reviewedBy,
      reviewReason,
      reviewedAt,
    }) {
      const res = await pool.query<RecommendationRow>(
        `UPDATE public.hotspot_recommendations
         SET status = $1,
             reviewed_by = $2,
             review_reason = $3,
             reviewed_at = $4,
             version = version + 1,
             updated_at = transaction_timestamp()
         WHERE recommendation_id = $5 AND version = $6
         RETURNING *`,
        [status, reviewedBy, reviewReason, reviewedAt, recommendationId, expectedVersion],
      )
      const row = res.rows[0]
      if (!row) {
        const exists = await pool.query(
          'SELECT 1 FROM public.hotspot_recommendations WHERE recommendation_id = $1',
          [recommendationId],
        )
        return exists.rowCount ? 'CONFLICT' : 'NOT_FOUND'
      }
      return mapRec(row)
    },
  }
}
