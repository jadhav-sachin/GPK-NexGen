import { z } from 'zod'
import { id, language, sourceId, mutation, text, timestamp, version, priority } from './common.js'

export const intakeImage = z.strictObject({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z.string().trim().min(16).max(5_500_000),
})
export const startConversation = z.strictObject({ language, idempotencyKey: id })
export const conversation = z.strictObject({ conversationId: id })
export const message = mutation.extend({
  text: z.string().trim().max(4000).default(''),
  source: z.enum(['text', 'transcript', 'image']),
  image: intakeImage.optional(),
}).refine(m => m.text.trim().length > 0 || Boolean(m.image), {
  message: 'Message text or image is required',
})
export const draft = z.strictObject({
  title: z.string().trim().min(1).max(160).nullable().optional(),
  description: text.nullable(), categoryId: sourceId.nullable(), location: text.nullable(),
  urgency: priority.nullable(),
})
export const editDraft = mutation.extend({ draft })
export const draftReply = z.strictObject({
  reply: text, draft, draftVersion: version, missingFields: z.array(draft.keyof()),
})
export const confirmDraft = z.strictObject({ draftVersion: version, idempotencyKey: id })
export const submission = z.strictObject({ grievanceId: id, reference: sourceId, runId: id })
export const conversationMessage = z.strictObject({
  messageId: id,
  role: z.enum(['citizen', 'assistant']),
  source: z.enum(['text', 'transcript', 'image', 'assistant']),
  content: text,
  createdAt: timestamp,
})
export const conversationState = z.strictObject({
  conversationId: id,
  language,
  status: z.enum(['OPEN', 'CONFIRMED']),
  draft,
  draftVersion: version,
  missingFields: z.array(draft.keyof()),
  messages: z.array(conversationMessage).max(200),
  submission: submission.nullable(),
})
export const conversationSummary = z.strictObject({
  conversationId: id,
  language,
  status: z.enum(['OPEN', 'CONFIRMED']),
  draftVersion: version,
  summaryPreview: z.string().max(160).nullable(),
  updatedAt: timestamp,
})
