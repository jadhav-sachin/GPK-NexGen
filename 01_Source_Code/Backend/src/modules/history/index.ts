export {
  DEFAULT_EMBEDDING_VERSION,
  buildHistoricalDocumentText,
  cosineSimilarity,
  createGeminiEmbeddingProvider,
  hashEmbeddingContent,
  toPgVectorLiteral,
  validateEmbeddingVector,
} from './embeddings.js'
export { indexHistoricalEmbeddings, type IndexOptions } from './indexer.js'
export { createHistoryRouter } from './router.js'
export { createHistoryService, extractSearchTokens, type HistoryService } from './service.js'
export { createInMemoryHistoryStore } from './store-memory.js'
export { createPgHistoryStore } from './store-pg.js'
export {
  EmbeddingError,
  type EmbeddingErrorCode,
  type EmbeddingProvider,
  type EmbeddingTaskType,
  type EvidenceKind,
  type EvidenceMatch,
  type FallbackReason,
  type HistoricalRecord,
  type HistorySearchInput,
  type HistorySearchResult,
  type HistoryStore,
  type IndexRecordCandidate,
  type IndexRunSummary,
  type KeywordSearchRow,
  type RetrievalMode,
  type StoredEmbedding,
  type VectorSearchRow,
} from './types.js'
