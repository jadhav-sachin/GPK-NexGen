import type { TraceBoundary } from '../../ai/tracing/index.js'
import { DomainError } from '../policy/index.js'
import { validateEmbeddingVector } from './embeddings.js'
import {
  EmbeddingError,
  type EmbeddingProvider,
  type EvidenceMatch,
  type FallbackReason,
  type HistoricalRecord,
  type HistorySearchInput,
  type HistorySearchResult,
  type HistoryStore,
} from './types.js'

const DEFAULT_TOP_K = 5
const DEFAULT_MIN_SIMILARITY = 0.35
const CANDIDATE_MULTIPLIER = 4
const MAX_CANDIDATES = 100
const MAX_SNIPPET_CHARS = 4000
const MAX_KEYWORD_TOKENS = 12

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'our', 'your', 'near', 'into', 'about',
  'there', 'been', 'will', 'would', 'could', 'should', 'please', 'help', 'issue',
])

export function extractSearchTokens(query: string): string[] {
  const matches = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const unique: string[] = []
  const seen = new Set<string>()
  for (const token of matches) {
    if (token.length < 2 || STOPWORDS.has(token) || seen.has(token)) continue
    seen.add(token)
    unique.push(token)
    if (unique.length >= MAX_KEYWORD_TOKENS) break
  }
  return unique
}

function hasResolvedEvidence(record: HistoricalRecord): boolean {
  const status = record.status.trim().toLowerCase()
  const isTerminal = status === 'resolved' || status === 'closed'
  const hasText = typeof record.resolutionText === 'string' && record.resolutionText.trim().length > 0
  return isTerminal && hasText
}

function formatSnippet(record: HistoricalRecord): string {
  const base = record.complaintText.trim()
  const resolution = record.resolutionText?.trim()
  const combined = resolution ? `${base} | Resolution: ${resolution}` : base
  return combined.length > MAX_SNIPPET_CHARS ? combined.slice(0, MAX_SNIPPET_CHARS).trim() : combined
}

function encodeOffsetCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url')
}

function decodeOffsetCursor(cursor: string): number | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as { offset?: unknown }).offset === 'number' &&
      Number.isInteger((parsed as { offset: number }).offset) &&
      (parsed as { offset: number }).offset >= 0
    ) {
      return (parsed as { offset: number }).offset
    }
    return null
  } catch {
    return null
  }
}

function toEvidenceMatch(params: {
  record: HistoricalRecord
  similarity: number | null
  retrieval: 'VECTOR' | 'KEYWORD'
  categoryId?: string | undefined
  rankScore: number
  model: string | null
  dimensions: number | null
}): EvidenceMatch {
  const { record, similarity, retrieval, categoryId, rankScore, model, dimensions } = params
  const hasResolution = hasResolvedEvidence(record)
  const categoryCompatible = Boolean(categoryId && record.categoryId === categoryId)
  return {
    sourceId: record.grievanceId,
    snippet: formatSnippet(record),
    resolutionText: record.resolutionText?.trim() ? record.resolutionText.trim() : null,
    hasResolution,
    status: record.status,
    categoryId: record.categoryId,
    category: record.category,
    subcategory: record.subcategory,
    departmentId: record.departmentId,
    broadLocationTaluka: record.broadLocationTaluka,
    broadLocationLocality: record.broadLocationLocality,
    similarity,
    categoryCompatible,
    rankScore,
    evidenceKind: hasResolution ? 'RESOLVED_PRECEDENT' : 'UNRESOLVED_EVIDENCE',
    retrieval,
    model,
    dimensions,
  }
}

function sortMatches(matches: EvidenceMatch[]): EvidenceMatch[] {
  return [...matches].sort((a, b) => {
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore
    if ((b.similarity ?? -2) !== (a.similarity ?? -2)) return (b.similarity ?? -2) - (a.similarity ?? -2)
    return a.sourceId.localeCompare(b.sourceId)
  })
}

function paginateMatches(matches: EvidenceMatch[], offset: number, limit: number) {
  const items = matches.slice(offset, offset + limit)
  const nextOffset = offset + items.length
  return {
    items,
    nextCursor: nextOffset < matches.length ? encodeOffsetCursor(nextOffset) : null,
  }
}

export function createHistoryService(deps: {
  readonly store: HistoryStore
  readonly embedder?: EmbeddingProvider | undefined
  readonly minSimilarity?: number
  readonly tracing?: TraceBoundary | undefined
}) {
  const { store, embedder, tracing } = deps
  const defaultMinSimilarity = deps.minSimilarity ?? DEFAULT_MIN_SIMILARITY

  async function runKeywordFallback(
    input: { query: string; categoryId?: string | undefined; candidateLimit: number; offset: number; limit: number },
    reason: FallbackReason,
  ): Promise<HistorySearchResult> {
    const tokens = extractSearchTokens(input.query)
    if (tokens.length === 0) {
      return {
        items: [],
        resolvedPrecedents: [],
        unresolvedEvidence: [],
        nextCursor: null,
        retrievalMode: 'NONE',
        fallbackReason: 'NO_RELEVANT_MATCH',
        insufficientEvidence: true,
        policyAuthority: false,
        model: null,
        dimensions: null,
      }
    }
    const rows = await store.searchByKeyword({
      tokens,
      categoryId: input.categoryId,
      limit: input.candidateLimit,
    })
    if (rows.length === 0) {
      return {
        items: [],
        resolvedPrecedents: [],
        unresolvedEvidence: [],
        nextCursor: null,
        retrievalMode: 'KEYWORD',
        fallbackReason: 'NO_RELEVANT_MATCH',
        insufficientEvidence: true,
        policyAuthority: false,
        model: null,
        dimensions: null,
      }
    }
    const ranked = sortMatches(
      rows.map(row => {
        const hasRes = hasResolvedEvidence(row.record)
        const baseScore = row.matchCount / tokens.length
        const catBoost = input.categoryId && row.record.categoryId === input.categoryId ? 0.05 : 0
        const resBoost = hasRes ? 0.08 : 0
        return toEvidenceMatch({
          record: row.record,
          similarity: null,
          retrieval: 'KEYWORD',
          categoryId: input.categoryId,
          rankScore: baseScore + catBoost + resBoost,
          model: null,
          dimensions: null,
        })
      }),
    )
    const { items, nextCursor } = paginateMatches(ranked, input.offset, input.limit)
    return {
      items,
      resolvedPrecedents: items.filter(i => i.evidenceKind === 'RESOLVED_PRECEDENT'),
      unresolvedEvidence: items.filter(i => i.evidenceKind === 'UNRESOLVED_EVIDENCE'),
      nextCursor,
      retrievalMode: 'KEYWORD',
      fallbackReason: reason,
      insufficientEvidence: items.length === 0,
      policyAuthority: false,
      model: null,
      dimensions: null,
    }
  }

  return {
    async search(input: HistorySearchInput, traceContext?: { readonly requestId?: string | null }): Promise<HistorySearchResult> {
      const trimmed = input.query.trim()
      if (!trimmed) {
        throw new DomainError('VALIDATION', 'Search query is required')
      }
      const endSpan = tracing?.startRetrieval({
        requestId: traceContext?.requestId ?? null,
        categoryId: input.categoryId ?? null,
      })
      const finish = (result: HistorySearchResult): HistorySearchResult => {
        endSpan?.({
          retrievalMode: result.retrievalMode,
          fallbackReason: result.fallbackReason,
          evidenceIds: result.items.map(i => i.sourceId),
          totalMatches: result.items.length,
          insufficientEvidence: result.insufficientEvidence,
          model: result.model,
          dimensions: result.dimensions,
        })
        return result
      }
      const limit = Math.max(1, Math.min(MAX_CANDIDATES, Math.floor(input.limit ?? DEFAULT_TOP_K)))
      const offset = input.cursor ? decodeOffsetCursor(input.cursor) : 0
      if (offset === null) {
        endSpan?.({
          retrievalMode: 'NONE',
          fallbackReason: 'INVALID_CURSOR',
          evidenceIds: [],
          totalMatches: 0,
          insufficientEvidence: true,
        })
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }
      const minSimilarity = input.minSimilarity ?? defaultMinSimilarity
      const candidateLimit = Math.min(MAX_CANDIDATES, Math.max(limit * CANDIDATE_MULTIPLIER, offset + limit))

      if (!embedder) {
        return finish(await runKeywordFallback(
          { query: trimmed, categoryId: input.categoryId, candidateLimit, offset, limit },
          'MISSING_EMBEDDINGS',
        ))
      }

      const activeCount = await store.countEmbeddings(embedder.model, embedder.dimensions)
      if (activeCount === 0) {
        return finish(await runKeywordFallback(
          { query: trimmed, categoryId: input.categoryId, candidateLimit, offset, limit },
          'MISSING_EMBEDDINGS',
        ))
      }

      let queryVector: number[]
      try {
        const vectors = await embedder.embedTexts([trimmed], 'RETRIEVAL_QUERY')
        queryVector = validateEmbeddingVector(vectors[0], embedder.dimensions)
      } catch (error) {
        const fallbackReason: FallbackReason =
          error instanceof EmbeddingError && error.code === 'DIMENSION_MISMATCH'
            ? 'DIMENSION_MISMATCH'
            : 'PROVIDER_UNAVAILABLE'
        return finish(await runKeywordFallback(
          { query: trimmed, categoryId: input.categoryId, candidateLimit, offset, limit },
          fallbackReason,
        ))
      }

      let rows
      try {
        rows = await store.searchByVector({
          embedding: queryVector,
          model: embedder.model,
          dimensions: embedder.dimensions,
          categoryId: input.categoryId,
          limit: candidateLimit,
        })
      } catch (error) {
        const fallbackReason: FallbackReason =
          error instanceof EmbeddingError && error.code === 'DIMENSION_MISMATCH'
            ? 'DIMENSION_MISMATCH'
            : 'PROVIDER_UNAVAILABLE'
        return finish(await runKeywordFallback(
          { query: trimmed, categoryId: input.categoryId, candidateLimit, offset, limit },
          fallbackReason,
        ))
      }

      const relevant = rows.filter(row => row.similarity >= minSimilarity)
      if (relevant.length === 0) {
        return finish({
          items: [],
          resolvedPrecedents: [],
          unresolvedEvidence: [],
          nextCursor: null,
          retrievalMode: 'VECTOR',
          fallbackReason: 'NO_RELEVANT_MATCH',
          insufficientEvidence: true,
          policyAuthority: false,
          model: embedder.model,
          dimensions: embedder.dimensions,
        })
      }

      const ranked = sortMatches(
        relevant.map(row => {
          const hasRes = hasResolvedEvidence(row.record)
          const catBoost = input.categoryId && row.record.categoryId === input.categoryId ? 0.05 : 0
          const resBoost = hasRes ? 0.08 : 0
          return toEvidenceMatch({
            record: row.record,
            similarity: row.similarity,
            retrieval: 'VECTOR',
            categoryId: input.categoryId,
            rankScore: row.similarity + catBoost + resBoost,
            model: row.model,
            dimensions: row.dimensions,
          })
        }),
      )

      const { items, nextCursor } = paginateMatches(ranked, offset, limit)
      return finish({
        items,
        resolvedPrecedents: items.filter(i => i.evidenceKind === 'RESOLVED_PRECEDENT'),
        unresolvedEvidence: items.filter(i => i.evidenceKind === 'UNRESOLVED_EVIDENCE'),
        nextCursor,
        retrievalMode: 'VECTOR',
        fallbackReason: null,
        insufficientEvidence: items.length === 0,
        policyAuthority: false,
        model: embedder.model,
        dimensions: embedder.dimensions,
      })
    },
  }
}

export type HistoryService = ReturnType<typeof createHistoryService>
