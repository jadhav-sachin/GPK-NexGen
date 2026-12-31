import { z } from 'zod'
import { pagination, sourceId, text } from './common.js'

export const historyQuery = pagination.extend({ query: text, categoryId: sourceId.optional() })
export const evidence = z.strictObject({
  sourceId, snippet: text, similarity: z.number().min(-1).max(1).nullable(),
  retrieval: z.enum(['VECTOR', 'KEYWORD']),
})
