import { z } from 'zod'
import { id, language, sourceId, mutation, text, version, priority } from './common.js'

export const startConversation = z.strictObject({ language, idempotencyKey: id })
export const conversation = z.strictObject({ conversationId: id })
export const message = mutation.extend({ text, source: z.enum(['text', 'transcript']) })
export const draft = z.strictObject({
  description: text.nullable(), categoryId: sourceId.nullable(), location: text.nullable(),
  urgency: priority.nullable(),
})
export const editDraft = mutation.extend({ draft })
export const draftReply = z.strictObject({
  reply: text, draft, draftVersion: version, missingFields: z.array(draft.keyof()),
})
export const confirmDraft = z.strictObject({ draftVersion: version, idempotencyKey: id })
export const submission = z.strictObject({ grievanceId: id, reference: sourceId, runId: id })
