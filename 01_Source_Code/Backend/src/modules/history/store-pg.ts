import type { Pool } from 'pg'
import { toPgVectorLiteral } from './embeddings.js'
import type {
  HistoricalRecord,
  HistoryStore,
  KeywordSearchRow,
  VectorSearchRow,
} from './types.js'

type HistoricalDbRow = {
  grievance_id: string
  complaint_text: string
  category_id: string
  category: string
  subcategory: string
  department_id: string
  broad_location_taluka: string
  broad_location_locality: string
  submission_date: Date | string
  resolution_date: Date | string | null
  status: string
  resolution_text: string | null
  priority: string
  sensitive: boolean
  identity_hiding: boolean
}

function dateString(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
}

function mapHistoricalRow(row: HistoricalDbRow): HistoricalRecord {
  return {
    grievanceId: row.grievance_id,
    complaintText: row.complaint_text,
    categoryId: row.category_id,
    category: row.category,
    subcategory: row.subcategory,
    departmentId: row.department_id,
    broadLocationTaluka: row.broad_location_taluka,
    broadLocationLocality: row.broad_location_locality,
    submissionDate: dateString(row.submission_date),
    resolutionDate: row.resolution_date ? dateString(row.resolution_date) : null,
    status: row.status,
    resolutionText: row.resolution_text,
    priority: row.priority,
    sensitive: Boolean(row.sensitive),
    identityHiding: Boolean(row.identity_hiding),
  }
}

const HISTORICAL_COLUMNS = `
  h.grievance_id, h.complaint_text, h.category_id, h.category, h.subcategory,
  h.department_id, h.broad_location_taluka, h.broad_location_locality,
  h.submission_date, h.resolution_date, h.status, h.resolution_text,
  h.priority, h.sensitive, h.identity_hiding`

function escapeLike(token: string): string {
  return token.replace(/[\\%_]/g, '\\$&')
}

export function createPgHistoryStore(pool: Pool): HistoryStore {
  return {
    async listAllHistoricalRecords() {
      const res = await pool.query<HistoricalDbRow>(
        `SELECT ${HISTORICAL_COLUMNS}
         FROM nivaran_source.historical_grievances h
         ORDER BY h.grievance_id ASC`,
      )
      return res.rows.map(mapHistoricalRow)
    },

    async listEmbeddingMetadata(model) {
      const res = await pool.query<{
        grievance_id: string
        dimensions: number
        embedding_version: string
        content_hash: string
      }>(
        `SELECT grievance_id, dimensions, embedding_version, content_hash
         FROM public.historical_embeddings
         WHERE model = $1`,
        [model],
      )
      const map = new Map<string, { dimensions: number; embeddingVersion: string; contentHash: string }>()
      for (const row of res.rows) {
        map.set(row.grievance_id, {
          dimensions: Number(row.dimensions),
          embeddingVersion: row.embedding_version,
          contentHash: row.content_hash,
        })
      }
      return map
    },

    async upsertEmbeddings(rows) {
      if (rows.length === 0) return 0
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        for (const row of rows) {
          const literal = toPgVectorLiteral(row.embedding, row.dimensions)
          await client.query(
            `INSERT INTO public.historical_embeddings (
               grievance_id, model, dimensions, embedding_version, content_hash, embedding, indexed_at
             )
             VALUES ($1, $2, $3, $4, $5, $6::vector, transaction_timestamp())
             ON CONFLICT (grievance_id, model) DO UPDATE
               SET dimensions = EXCLUDED.dimensions,
                   embedding_version = EXCLUDED.embedding_version,
                   content_hash = EXCLUDED.content_hash,
                   embedding = EXCLUDED.embedding,
                   indexed_at = transaction_timestamp()`,
            [row.grievanceId, row.model, row.dimensions, row.embeddingVersion, row.contentHash, literal],
          )
        }
        await client.query('COMMIT')
        return rows.length
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async countEmbeddings(model, dimensions) {
      const res = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM public.historical_embeddings
         WHERE model = $1
           AND dimensions = $2
           AND vector_dims(embedding) = $2`,
        [model, dimensions],
      )
      return Number(res.rows[0]?.count ?? 0)
    },

    async searchByVector({ embedding, model, dimensions, limit, categoryId }) {
      const literal = toPgVectorLiteral(embedding, dimensions)
      const params: unknown[] = [literal, model, dimensions]
      let categorySql = ''
      if (categoryId) {
        params.push(categoryId)
        categorySql = `AND h.category_id = $${params.length}`
      }
      params.push(limit)
      const res = await pool.query<HistoricalDbRow & { similarity: number; model: string; dimensions: number }>(
        `SELECT ${HISTORICAL_COLUMNS},
                (1 - (e.embedding <=> $1::vector))::double precision AS similarity,
                e.model,
                e.dimensions
         FROM public.historical_embeddings e
         JOIN nivaran_source.historical_grievances h ON h.grievance_id = e.grievance_id
         WHERE e.model = $2
           AND e.dimensions = $3
           AND vector_dims(e.embedding) = $3
           ${categorySql}
         ORDER BY e.embedding <=> $1::vector ASC, h.grievance_id ASC
         LIMIT $${params.length}`,
        params,
      )
      return res.rows.map((row): VectorSearchRow => ({
        record: mapHistoricalRow(row),
        similarity: Math.max(-1, Math.min(1, Number(row.similarity))),
        model: row.model,
        dimensions: Number(row.dimensions),
      }))
    },

    async searchByKeyword({ tokens, limit, categoryId }) {
      if (tokens.length === 0) return []
      const params: unknown[] = []
      const scoreParts: string[] = []
      const orParts: string[] = []
      for (const token of tokens) {
        params.push(`%${escapeLike(token)}%`)
        const p = `$${params.length}`
        const expr = `(
          h.complaint_text ILIKE ${p} ESCAPE '\\' OR
          h.category ILIKE ${p} ESCAPE '\\' OR
          h.subcategory ILIKE ${p} ESCAPE '\\' OR
          h.broad_location_taluka ILIKE ${p} ESCAPE '\\' OR
          h.broad_location_locality ILIKE ${p} ESCAPE '\\' OR
          COALESCE(h.resolution_text, '') ILIKE ${p} ESCAPE '\\'
        )`
        scoreParts.push(`CASE WHEN ${expr} THEN 1 ELSE 0 END`)
        orParts.push(expr)
      }
      let categorySql = ''
      if (categoryId) {
        params.push(categoryId)
        categorySql = `AND h.category_id = $${params.length}`
      }
      params.push(limit)
      const res = await pool.query<HistoricalDbRow & { match_count: number }>(
        `SELECT ${HISTORICAL_COLUMNS},
                (${scoreParts.join(' + ')})::int AS match_count
         FROM nivaran_source.historical_grievances h
         WHERE (${orParts.join(' OR ')})
           ${categorySql}
         ORDER BY match_count DESC, h.grievance_id ASC
         LIMIT $${params.length}`,
        params,
      )
      return res.rows.map((row): KeywordSearchRow => ({
        record: mapHistoricalRow(row),
        matchCount: Number(row.match_count),
      }))
    },
  }
}
