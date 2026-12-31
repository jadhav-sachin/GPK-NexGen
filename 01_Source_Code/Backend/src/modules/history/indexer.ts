import {
  DEFAULT_EMBEDDING_VERSION,
  buildHistoricalDocumentText,
  hashEmbeddingContent,
  validateEmbeddingVector,
} from './embeddings.js'
import {
  EmbeddingError,
  type EmbeddingProvider,
  type HistoryStore,
  type IndexRecordCandidate,
  type IndexRunSummary,
} from './types.js'

export type IndexOptions = {
  readonly batchSize?: number
  readonly delayMs?: number
  readonly limit?: number
  readonly regenerate?: boolean
  readonly dryRun?: boolean
  readonly embeddingVersion?: string
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Repeatable, safe batch indexer for historical grievance embeddings.
 * - Skips unchanged records (matching model, dimensions, embeddingVersion, and contentHash).
 * - Never holds a database transaction open across provider calls.
 * - Never wipes existing valid embeddings when a batch fails.
 */
export async function indexHistoricalEmbeddings(deps: {
  readonly store: HistoryStore
  readonly provider: EmbeddingProvider
  readonly options?: IndexOptions
}): Promise<IndexRunSummary> {
  const { store, provider } = deps
  const opts = deps.options ?? {}
  const batchSize = Math.max(1, Math.min(100, Math.floor(opts.batchSize ?? 16)))
  const delayMs = Math.max(0, Math.floor(opts.delayMs ?? 0))
  const regenerate = Boolean(opts.regenerate)
  const dryRun = Boolean(opts.dryRun)
  const embeddingVersion = opts.embeddingVersion ?? DEFAULT_EMBEDDING_VERSION

  const [records, existingMeta] = await Promise.all([
    store.listAllHistoricalRecords(),
    store.listEmbeddingMetadata(provider.model),
  ])

  const allCandidates: IndexRecordCandidate[] = []
  let skippedUnchanged = 0

  for (const record of records) {
    const documentText = buildHistoricalDocumentText(record)
    const contentHash = hashEmbeddingContent(documentText, embeddingVersion)
    const existing = existingMeta.get(record.grievanceId)
    const unchanged =
      !regenerate &&
      existing !== undefined &&
      existing.dimensions === provider.dimensions &&
      existing.embeddingVersion === embeddingVersion &&
      existing.contentHash === contentHash

    if (unchanged) {
      skippedUnchanged++
      continue
    }
    allCandidates.push({ ...record, documentText, contentHash })
  }

  const candidates =
    opts.limit !== undefined && opts.limit >= 0
      ? allCandidates.slice(0, Math.floor(opts.limit))
      : allCandidates

  if (dryRun || candidates.length === 0) {
    return {
      model: provider.model,
      dimensions: provider.dimensions,
      embeddingVersion,
      totalRecords: records.length,
      candidates: candidates.length,
      skippedUnchanged,
      indexed: 0,
      failed: 0,
      batches: 0,
      dryRun,
      errorCodes: [],
    }
  }

  let indexed = 0
  let failed = 0
  let batches = 0
  const errorCodes = new Set<string>()

  for (let offset = 0; offset < candidates.length; offset += batchSize) {
    const batch = candidates.slice(offset, offset + batchSize)
    batches++
    try {
      const vectors = await provider.embedTexts(
        batch.map(item => item.documentText),
        'RETRIEVAL_DOCUMENT',
      )
      if (vectors.length !== batch.length) {
        throw new EmbeddingError(
          'INVALID_VECTOR',
          `Expected ${batch.length} vectors for batch, received ${vectors.length}`,
        )
      }
      const rows = batch.map((item, idx) => ({
        grievanceId: item.grievanceId,
        model: provider.model,
        dimensions: provider.dimensions,
        embeddingVersion,
        contentHash: item.contentHash,
        embedding: validateEmbeddingVector(vectors[idx], provider.dimensions),
      }))
      indexed += await store.upsertEmbeddings(rows)
    } catch (error) {
      failed += batch.length
      errorCodes.add(error instanceof EmbeddingError ? error.code : 'PROVIDER_UNAVAILABLE')
    }
    if (delayMs > 0 && offset + batchSize < candidates.length) {
      await sleep(delayMs)
    }
  }

  return {
    model: provider.model,
    dimensions: provider.dimensions,
    embeddingVersion,
    totalRecords: records.length,
    candidates: candidates.length,
    skippedUnchanged,
    indexed,
    failed,
    batches,
    dryRun: false,
    errorCodes: [...errorCodes],
  }
}
