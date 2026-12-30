import { createHash } from 'node:crypto'
import type { GoogleGenAI } from '@google/genai'
import {
  EmbeddingError,
  type EmbeddingProvider,
  type EmbeddingTaskType,
  type HistoricalRecord,
} from './types.js'

export const DEFAULT_EMBEDDING_VERSION = 'v1-doc'
const MAX_DOCUMENT_CHARS = 3000

export function validateEmbeddingVector(values: unknown, expectedDimensions: number): number[] {
  if (!Array.isArray(values)) {
    throw new EmbeddingError('INVALID_VECTOR', 'Embedding response is not a numeric array')
  }
  if (values.length !== expectedDimensions) {
    throw new EmbeddingError(
      'DIMENSION_MISMATCH',
      `Expected ${expectedDimensions} embedding dimensions, received ${values.length}`,
    )
  }
  const out = new Array<number>(values.length)
  let normSq = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new EmbeddingError('INVALID_VECTOR', 'Embedding contains non-finite value')
    }
    out[i] = v
    normSq += v * v
  }
  if (normSq === 0) {
    throw new EmbeddingError('INVALID_VECTOR', 'Embedding vector must be non-zero')
  }
  return out
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) {
    throw new EmbeddingError(
      'DIMENSION_MISMATCH',
      `Cannot compute cosine similarity for dimensions ${a.length} and ${b.length}`,
    )
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const av = a[i]!
    const bv = b[i]!
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  if (normA === 0 || normB === 0) {
    throw new EmbeddingError('INVALID_VECTOR', 'Cannot compute cosine similarity with a zero vector')
  }
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB))
  return Math.max(-1, Math.min(1, raw))
}

/**
 * Builds deterministic document text strictly from non-authoritative historical fields.
 * Intentionally excludes policy flags and ai_auto_closed so history is never embedded as policy.
 */
export function buildHistoricalDocumentText(record: HistoricalRecord): string {
  const parts = [
    `Category: ${record.category.trim()} / ${record.subcategory.trim()}`,
    `Location: ${record.broadLocationTaluka.trim()}, ${record.broadLocationLocality.trim()}`,
    `Complaint: ${record.complaintText.trim()}`,
  ]
  if (record.resolutionText && record.resolutionText.trim()) {
    parts.push(`Recorded historical resolution: ${record.resolutionText.trim()}`)
  }
  const joined = parts.join('\n')
  return joined.length > MAX_DOCUMENT_CHARS ? joined.slice(0, MAX_DOCUMENT_CHARS).trim() : joined
}

export function hashEmbeddingContent(documentText: string, embeddingVersion: string): string {
  return createHash('sha256')
    .update(embeddingVersion)
    .update('\0')
    .update(documentText)
    .digest('hex')
}

export function toPgVectorLiteral(values: readonly number[], expectedDimensions: number): string {
  const checked = validateEmbeddingVector(values, expectedDimensions)
  return `[${checked.join(',')}]`
}

function classifyProviderError(error: unknown): { code: EmbeddingError['code']; retryable: boolean } {
  if (error instanceof EmbeddingError) {
    return {
      code: error.code,
      retryable: error.code === 'PROVIDER_UNAVAILABLE' || error.code === 'RATE_LIMITED' || error.code === 'TIMEOUT',
    }
  }
  const status =
    error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined
  const name = error instanceof Error ? error.name : ''
  if (name === 'AbortError' || name === 'TimeoutError') {
    return { code: 'TIMEOUT', retryable: true }
  }
  if (status === 429) {
    return { code: 'RATE_LIMITED', retryable: true }
  }
  if (status !== undefined && status >= 500) {
    return { code: 'PROVIDER_UNAVAILABLE', retryable: true }
  }
  return { code: 'PROVIDER_UNAVAILABLE', retryable: false }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createGeminiEmbeddingProvider(options: {
  readonly client: Pick<GoogleGenAI, 'models'>
  readonly model: string
  readonly dimensions: number
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly retryBaseMs?: number
}): EmbeddingProvider {
  const {
    client,
    model,
    dimensions,
    timeoutMs = 15_000,
    maxRetries = 2,
    retryBaseMs = 400,
  } = options

  async function embedOnce(texts: readonly string[], taskType: EmbeddingTaskType): Promise<number[][]> {
    if (texts.length === 0) return []
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Embedding timeout')), timeoutMs)
    try {
      const response = await client.models.embedContent({
        model,
        contents: [...texts],
        config: {
          taskType,
          outputDimensionality: dimensions,
          abortSignal: controller.signal,
        },
      })
      const embeddings = response.embeddings
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new EmbeddingError(
          'INVALID_VECTOR',
          `Expected ${texts.length} embeddings, received ${Array.isArray(embeddings) ? embeddings.length : 0}`,
        )
      }
      return embeddings.map(item => {
        const vec = validateEmbeddingVector(item.values, dimensions)
        const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0))
        return vec.map(v => v / norm)
      })
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    model,
    dimensions,
    async embedTexts(texts, taskType) {
      let attempt = 0
      while (true) {
        try {
          return await embedOnce(texts, taskType)
        } catch (error) {
          const { code, retryable } = classifyProviderError(error)
          if (!retryable || attempt >= maxRetries) {
            if (error instanceof EmbeddingError) throw error
            throw new EmbeddingError(code, `Embedding provider failed (${code})`)
          }
          attempt++
          await sleep(retryBaseMs * Math.pow(2, attempt - 1))
        }
      }
    },
  }
}
