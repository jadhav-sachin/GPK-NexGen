import { cosineSimilarity, validateEmbeddingVector } from './embeddings.js'
import type {
  HistoricalRecord,
  HistoryStore,
  KeywordSearchRow,
  StoredEmbedding,
  VectorSearchRow,
} from './types.js'

function matchesToken(haystack: string, token: string): boolean {
  return haystack.includes(token)
}

export function createInMemoryHistoryStore(seedRecords: readonly HistoricalRecord[] = []): HistoryStore & {
  addRecords(records: readonly HistoricalRecord[]): void
  getEmbedding(grievanceId: string, model: string): StoredEmbedding | undefined
} {
  const records = new Map(seedRecords.map(r => [r.grievanceId, r]))
  const embeddings = new Map<string, StoredEmbedding>()

  const embKey = (grievanceId: string, model: string) => `${grievanceId}\0${model}`

  return {
    addRecords(next) {
      for (const r of next) records.set(r.grievanceId, r)
    },

    getEmbedding(grievanceId, model) {
      return embeddings.get(embKey(grievanceId, model))
    },

    async listAllHistoricalRecords() {
      return [...records.values()].sort((a, b) => a.grievanceId.localeCompare(b.grievanceId))
    },

    async listEmbeddingMetadata(model) {
      const map = new Map<string, { dimensions: number; embeddingVersion: string; contentHash: string }>()
      for (const row of embeddings.values()) {
        if (row.model !== model) continue
        map.set(row.grievanceId, {
          dimensions: row.dimensions,
          embeddingVersion: row.embeddingVersion,
          contentHash: row.contentHash,
        })
      }
      return map
    },

    async upsertEmbeddings(rows) {
      const indexedAt = new Date().toISOString()
      for (const row of rows) {
        const vector = validateEmbeddingVector(row.embedding, row.dimensions)
        embeddings.set(embKey(row.grievanceId, row.model), {
          grievanceId: row.grievanceId,
          model: row.model,
          dimensions: row.dimensions,
          embeddingVersion: row.embeddingVersion,
          contentHash: row.contentHash,
          embedding: vector,
          indexedAt,
        })
      }
      return rows.length
    },

    async countEmbeddings(model, dimensions) {
      let count = 0
      for (const row of embeddings.values()) {
        if (row.model === model && row.dimensions === dimensions) count++
      }
      return count
    },

    async searchByVector({ embedding, model, dimensions, limit, categoryId }) {
      const queryVec = validateEmbeddingVector(embedding, dimensions)
      const ranked: VectorSearchRow[] = []
      for (const stored of embeddings.values()) {
        if (stored.model !== model || stored.dimensions !== dimensions) continue
        const record = records.get(stored.grievanceId)
        if (!record) continue
        if (categoryId && record.categoryId !== categoryId) continue
        const similarity = cosineSimilarity(queryVec, stored.embedding)
        ranked.push({
          record,
          similarity,
          model: stored.model,
          dimensions: stored.dimensions,
        })
      }
      ranked.sort((a, b) => {
        if (b.similarity !== a.similarity) return b.similarity - a.similarity
        return a.record.grievanceId.localeCompare(b.record.grievanceId)
      })
      return ranked.slice(0, limit)
    },

    async searchByKeyword({ tokens, limit, categoryId }) {
      if (tokens.length === 0) return []
      const hits: KeywordSearchRow[] = []
      for (const record of records.values()) {
        if (categoryId && record.categoryId !== categoryId) continue
        const haystack = [
          record.complaintText,
          record.category,
          record.subcategory,
          record.broadLocationTaluka,
          record.broadLocationLocality,
          record.resolutionText ?? '',
        ]
          .join(' ')
          .toLowerCase()
        let matchCount = 0
        for (const token of tokens) {
          if (matchesToken(haystack, token)) matchCount++
        }
        if (matchCount > 0) hits.push({ record, matchCount })
      }
      hits.sort((a, b) => {
        if (b.matchCount !== a.matchCount) return b.matchCount - a.matchCount
        return a.record.grievanceId.localeCompare(b.record.grievanceId)
      })
      return hits.slice(0, limit)
    },
  }
}
