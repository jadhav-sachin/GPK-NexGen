import { GoogleGenAI } from '@google/genai'
import { Pool } from 'pg'
import { databaseCA, loadSettings } from '../../../Backend/src/config/env.js'
import {
  createGeminiEmbeddingProvider,
  createPgHistoryStore,
  indexHistoricalEmbeddings,
} from '../../../Backend/src/modules/history/index.js'

function parseFlagNumber(args: readonly string[], name: string): number | undefined {
  const idx = args.indexOf(name)
  if (idx < 0) return undefined
  const raw = args[idx + 1]
  if (!raw || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid numeric value for ${name}`)
  }
  return Number(raw)
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const regenerate = args.includes('--regenerate')
  const batchSize = parseFlagNumber(args, '--batch-size') ?? 16
  const delayMs = parseFlagNumber(args, '--delay-ms') ?? 250
  const limit = parseFlagNumber(args, '--limit')

  const settings = loadSettings()
  if (!settings.DATABASE_URL) {
    throw new Error('DATABASE_URL is required')
  }
  if (!dryRun && !settings.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required unless --dry-run is specified')
  }

  const host = new URL(settings.DATABASE_URL).hostname
  const loopback = host === '127.0.0.1' || host === '[::1]'
  const ca = loopback ? undefined : databaseCA(settings)
  const pool = new Pool({
    connectionString: settings.DATABASE_URL,
    ssl: loopback ? false : { rejectUnauthorized: true, ...(ca && { ca }) },
    max: 2,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  })

  try {
    const store = createPgHistoryStore(pool)
    const provider = createGeminiEmbeddingProvider({
      client: new GoogleGenAI({ apiKey: settings.GEMINI_API_KEY ?? 'dry-run-placeholder', apiVersion: 'v1beta' }),
      model: settings.EMBEDDING_MODEL,
      dimensions: settings.EMBEDDING_DIMENSIONS,
    })

    const summary = await indexHistoricalEmbeddings({
      store,
      provider,
      options: {
        batchSize,
        delayMs,
        regenerate,
        dryRun,
        ...(limit !== undefined ? { limit } : {}),
      },
    })
    console.info(JSON.stringify(summary, null, 2))
    if (summary.failed > 0) {
      process.exitCode = 1
    }
  } finally {
    await pool.end()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Embedding indexing failed')
  process.exitCode = 1
})
