export type RetrievalMode = 'VECTOR' | 'KEYWORD' | 'NONE'

export type EvidenceKind = 'RESOLVED_PRECEDENT' | 'UNRESOLVED_EVIDENCE'

export type FallbackReason =
  | 'MISSING_EMBEDDINGS'
  | 'PROVIDER_UNAVAILABLE'
  | 'DIMENSION_MISMATCH'
  | 'NO_RELEVANT_MATCH'

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'

export type EmbeddingErrorCode =
  | 'DIMENSION_MISMATCH'
  | 'INVALID_VECTOR'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'TIMEOUT'

export class EmbeddingError extends Error {
  constructor(
    public readonly code: EmbeddingErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'EmbeddingError'
  }
}

export interface EmbeddingProvider {
  readonly model: string
  readonly dimensions: number
  embedTexts(texts: readonly string[], taskType: EmbeddingTaskType): Promise<number[][]>
}

export type HistoricalRecord = {
  readonly grievanceId: string
  readonly complaintText: string
  readonly categoryId: string
  readonly category: string
  readonly subcategory: string
  readonly departmentId: string
  readonly broadLocationTaluka: string
  readonly broadLocationLocality: string
  readonly submissionDate: string
  readonly resolutionDate: string | null
  readonly status: string
  readonly resolutionText: string | null
  readonly priority: string
  readonly sensitive: boolean
  readonly identityHiding: boolean
}

export type StoredEmbedding = {
  readonly grievanceId: string
  readonly model: string
  readonly dimensions: number
  readonly embeddingVersion: string
  readonly contentHash: string
  readonly embedding: readonly number[]
  readonly indexedAt: string
}

export type EvidenceMatch = {
  readonly sourceId: string
  readonly snippet: string
  readonly resolutionText: string | null
  readonly hasResolution: boolean
  readonly status: string
  readonly categoryId: string
  readonly category: string
  readonly subcategory: string
  readonly departmentId: string
  readonly broadLocationTaluka: string
  readonly broadLocationLocality: string
  readonly similarity: number | null
  readonly categoryCompatible: boolean
  readonly rankScore: number
  readonly evidenceKind: EvidenceKind
  readonly retrieval: 'VECTOR' | 'KEYWORD'
  readonly model: string | null
  readonly dimensions: number | null
}

export type HistorySearchInput = {
  readonly query: string
  readonly categoryId?: string | undefined
  readonly limit?: number | undefined
  readonly cursor?: string | undefined
  readonly minSimilarity?: number | undefined
}

export type HistorySearchResult = {
  readonly items: EvidenceMatch[]
  readonly resolvedPrecedents: EvidenceMatch[]
  readonly unresolvedEvidence: EvidenceMatch[]
  readonly nextCursor: string | null
  readonly retrievalMode: RetrievalMode
  readonly fallbackReason: FallbackReason | null
  readonly insufficientEvidence: boolean
  readonly policyAuthority: false
  readonly model: string | null
  readonly dimensions: number | null
}

export type IndexRecordCandidate = HistoricalRecord & {
  readonly contentHash: string
  readonly documentText: string
}

export type IndexRunSummary = {
  readonly model: string
  readonly dimensions: number
  readonly embeddingVersion: string
  readonly totalRecords: number
  readonly candidates: number
  readonly skippedUnchanged: number
  readonly indexed: number
  readonly failed: number
  readonly batches: number
  readonly dryRun: boolean
  readonly errorCodes: string[]
}

export type VectorSearchRow = {
  readonly record: HistoricalRecord
  readonly similarity: number
  readonly model: string
  readonly dimensions: number
}

export type KeywordSearchRow = {
  readonly record: HistoricalRecord
  readonly matchCount: number
}

export interface HistoryStore {
  listAllHistoricalRecords(): Promise<HistoricalRecord[]>
  listEmbeddingMetadata(model: string): Promise<Map<string, { dimensions: number; embeddingVersion: string; contentHash: string }>>
  upsertEmbeddings(rows: readonly Omit<StoredEmbedding, 'indexedAt'>[]): Promise<number>
  countEmbeddings(model: string, dimensions: number): Promise<number>
  searchByVector(input: {
    readonly embedding: readonly number[]
    readonly model: string
    readonly dimensions: number
    readonly limit: number
    readonly categoryId?: string | undefined
  }): Promise<VectorSearchRow[]>
  searchByKeyword(input: {
    readonly tokens: readonly string[]
    readonly limit: number
    readonly categoryId?: string | undefined
  }): Promise<KeywordSearchRow[]>
}
