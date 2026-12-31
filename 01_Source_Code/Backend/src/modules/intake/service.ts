import { createHash, randomUUID } from 'node:crypto'
import type { Language, RouteResponse } from '@nivaran/contracts'
import {
  EMPTY_DRAFT,
  computeMissingFields,
  localizedDraftReply,
  normalizeExtractionConfidence,
  validateIntakeImage,
  type ExtractFallbackReason,
  type IntakeDraft,
  type IntakeExtractor,
  type IntakeImageInput,
} from '../../ai/intake/index.js'
import { deriveStepKey, type AssignmentCheckpoint, type RunStore, type RunTx } from '../../ai/workflow/index.js'
import type { TraceBoundary } from '../../ai/tracing/index.js'
import type { GrievanceService, HumanCaller } from '../grievances/index.js'
import { DomainError, hashRequestPayload, type PolicyRepository } from '../policy/index.js'
import type { ConversationStore } from './store.js'

type ConversationDto = RouteResponse<'conversations'>['data']
type ConversationStateDto = RouteResponse<'conversation'>['data']
type DraftReplyDto = RouteResponse<'messages'>['data']
type SubmissionDto = RouteResponse<'confirm'>['data']

export type ExtractorFallbackEvent = {
  readonly requestId: string
  readonly conversationId: string
  readonly reason: ExtractFallbackReason
}

const MAX_CATEGORY_PAGES = 5

function normalizeDraftStrings(draft: IntakeDraft): IntakeDraft {
  return {
    title: draft.title?.trim() || null,
    description: draft.description?.trim() || null,
    categoryId: draft.categoryId || null,
    location: draft.location?.trim() || null,
    urgency: draft.urgency || null,
  }
}

function assertCitizenOwner(caller: HumanCaller, citizenId?: string): string {
  if (caller.principal.profile.role !== 'citizen') {
    throw new DomainError('FORBIDDEN', 'Only citizens can use conversational intake')
  }
  const userId = caller.principal.profile.userId
  if (citizenId && citizenId !== userId) {
    throw new DomainError('FORBIDDEN', 'Cannot access another citizen conversation')
  }
  return userId
}

export function createIntakeService(deps: {
  store: ConversationStore
  policies: PolicyRepository
  grievances: GrievanceService
  extractor: IntakeExtractor
  runs?: RunStore
  tracing?: TraceBoundary | undefined
  onRunEnqueued?: (runId: string) => void
  resolveRunCheckpoint?: (draft: IntakeDraft) => AssignmentCheckpoint
  onExtractorFallback?: (event: ExtractorFallbackEvent) => void
  now?: () => Date
}) {
  const { store, policies, grievances, extractor, runs, tracing, onRunEnqueued, resolveRunCheckpoint, onExtractorFallback } = deps
  const now = deps.now ?? (() => new Date())

  async function listAllCategories() {
    const items = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_CATEGORY_PAGES; page++) {
      const res = await policies.listCategories({ cursor, limit: 100 })
      items.push(...res.items)
      if (!res.nextCursor) break
      cursor = res.nextCursor
    }
    return items
  }

  return {
    async startConversation(
      caller: HumanCaller,
      input: { language: Language; idempotencyKey: string },
    ): Promise<ConversationDto> {
      const citizenId = assertCitizenOwner(caller)
      const requestHash = hashRequestPayload(input)
      return store.withTransaction(async tx => {
        const existing = await tx.getIdempotency('conversation_start', citizenId, input.idempotencyKey)
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existing.responseBody as ConversationDto
        }
        const at = now().toISOString()
        const conversationId = randomUUID()
        await tx.insertConversation({
          conversationId,
          citizenId,
          language: input.language,
          draft: { ...EMPTY_DRAFT },
          draftVersion: 1,
          extractionConfidence: null,
          status: 'OPEN',
          grievanceId: null,
          runId: null,
          createdAt: at,
          updatedAt: at,
        })
        const dto: ConversationDto = { conversationId }
        await tx.saveIdempotency({
          scope: 'conversation_start',
          callerId: citizenId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async listOpenConversations(caller: HumanCaller, limit = 10) {
      assertCitizenOwner(caller)
      if (!store.listOpenConversations) return []
      const rows = await store.listOpenConversations(caller.principal.profile.userId, Math.max(1, Math.min(20, limit)))
      return rows.map(r => ({
        conversationId: r.conversationId,
        language: r.language,
        status: r.status,
        draftVersion: r.draftVersion,
        summaryPreview: (r.draft.title?.trim() || r.draft.description?.trim() || '').slice(0, 120) || null,
        updatedAt: r.updatedAt,
      }))
    },

    async getConversation(
      caller: HumanCaller,
      conversationId: string,
    ): Promise<ConversationStateDto> {
      assertCitizenOwner(caller)
      const record = await store.getConversation(conversationId)
      if (!record) throw new DomainError('NOT_FOUND', 'Conversation not found')
      assertCitizenOwner(caller, record.citizenId)
      const messages = await store.listMessages(conversationId)
      let submission: SubmissionDto | null = null
      if (record.status === 'CONFIRMED' && record.grievanceId && record.runId) {
        const reference = store.getGrievanceReference
          ? await store.getGrievanceReference(record.grievanceId)
          : (await grievances.getGrievanceDetail(caller, record.grievanceId)).reference
        if (reference) {
          submission = { grievanceId: record.grievanceId, reference, runId: record.runId }
        }
      }
      const safeDraft = normalizeDraftStrings(record.draft)
      return {
        conversationId: record.conversationId,
        language: record.language,
        status: record.status,
        draft: safeDraft,
        draftVersion: record.draftVersion,
        missingFields: computeMissingFields(safeDraft),
        messages: messages.slice(-200).map(m => ({
          messageId: m.messageId,
          role: m.role,
          source: m.source,
          content: m.content,
          createdAt: m.createdAt,
        })),
        submission,
      }
    },

    async postMessage(
      caller: HumanCaller,
      conversationId: string,
      input: {
        text: string
        source: 'text' | 'transcript' | 'image'
        expectedVersion: number
        idempotencyKey: string
        image?: IntakeImageInput | undefined
      },
    ): Promise<DraftReplyDto> {
      const citizenId = assertCitizenOwner(caller)
      const trimmedText = input.text.trim()
      let validatedImage: IntakeImageInput | undefined
      let imageDigest: string | null = null
      if (input.image) {
        const checked = validateIntakeImage(input.image)
        if (!checked.ok) {
          throw new DomainError('VALIDATION', checked.reason)
        }
        validatedImage = { mimeType: input.image.mimeType, dataBase64: checked.dataBase64 }
        imageDigest = createHash('sha256').update(Buffer.from(checked.dataBase64, 'base64')).digest('hex')
      }
      if (!trimmedText && !validatedImage) {
        throw new DomainError('VALIDATION', 'Message text or image is required')
      }
      // Hash only the SHA-256 digest of any attached image; raw base64 is never persisted or logged.
      const requestHash = hashRequestPayload({
        text: trimmedText,
        source: input.source,
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
        imageDigest,
      })

      // Check idempotency BEFORE calling the external model provider to avoid duplicate quota spend.
      const replay = await store.withTransaction(async tx => {
        const existingIdem = await tx.getIdempotency(`conversation_msg:${conversationId}`, citizenId, input.idempotencyKey)
        if (!existingIdem) return null
        if (existingIdem.requestHash !== requestHash) {
          throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
        }
        return existingIdem.responseBody as DraftReplyDto
      })
      if (replay) return replay

      const precheck = await store.getConversation(conversationId)
      if (!precheck) throw new DomainError('NOT_FOUND', 'Conversation not found')
      assertCitizenOwner(caller, precheck.citizenId)
      if (precheck.status !== 'OPEN') {
        throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
      }
      if (precheck.draftVersion !== input.expectedVersion) {
        throw new DomainError('CONFLICT', 'Stale draft version')
      }

      // Call extractor OUTSIDE any open DB transaction.
      const categories = await listAllCategories()
      const endExtractSpan = tracing?.startIntakeExtract({
        requestId: caller.requestId,
        conversationId,
        language: precheck.language,
        source: input.source === 'image' ? 'text' : input.source,
      })
      let extracted
      try {
        extracted = await extractor.extract({
          language: precheck.language,
          message: trimmedText,
          currentDraft: precheck.draft,
          categories,
          ...(validatedImage ? { image: validatedImage } : {}),
        })
      } catch (error) {
        const errorCode =
          error instanceof DomainError
            ? error.code
            : 'EXTRACTOR_ERROR'
        endExtractSpan?.({
          outcome: 'FAILED',
          fallbackReason: errorCode,
          decisionSummary: `Intake extraction failed (${errorCode})`,
        })
        throw error
      }
      const extractedMissing = computeMissingFields(extracted.draft)
      endExtractSpan?.({
        outcome: extracted.malformedFallback ? 'FALLBACK' : 'SUCCEEDED',
        missingFieldCount: extractedMissing.length,
        hasCategorySuggestion: extracted.draft.categoryId !== null,
        fallbackReason: extracted.fallbackReason ?? null,
        decisionSummary: extracted.malformedFallback
          ? `Intake extraction fell back (${extracted.fallbackReason ?? 'malformed_output'}); ${extractedMissing.length} missing field(s)`
          : `Intake draft extracted; ${extractedMissing.length} missing field(s)`,
      })
      if (extracted.malformedFallback) {
        onExtractorFallback?.({
          requestId: caller.requestId,
          conversationId,
          reason: extracted.fallbackReason ?? 'malformed_output',
        })
      }

      return store.withTransaction(async tx => {
        const existingIdem = await tx.getIdempotency(`conversation_msg:${conversationId}`, citizenId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as DraftReplyDto
        }

        const current = await tx.getConversationForUpdate(conversationId)
        if (!current) throw new DomainError('NOT_FOUND', 'Conversation not found')
        assertCitizenOwner(caller, current.citizenId)
        if (current.status !== 'OPEN') {
          throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
        }
        if (current.draftVersion !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale draft version')
        }

        const at = now().toISOString()
        const validatedConfidence = extracted.malformedFallback
          ? null
          : normalizeExtractionConfidence(extracted.confidence)
        const safeExtractedDraft = normalizeDraftStrings(extracted.draft)
        const updated = await tx.updateDraftVersioned(
          conversationId,
          current.draftVersion,
          safeExtractedDraft,
          at,
          validatedConfidence,
        )
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent draft update')

        const messageContent = trimmedText || '[Photo attached]'
        await tx.insertMessage({
          messageId: randomUUID(),
          conversationId,
          role: 'citizen',
          // The messages_source_check DB constraint allows only ('text', 'transcript', 'assistant').
          source: input.source === 'image' ? 'text' : input.source,
          content: messageContent,
          createdAt: at,
        })
        await tx.insertMessage({
          messageId: randomUUID(),
          conversationId,
          role: 'assistant',
          source: 'assistant',
          content: extracted.reply,
          createdAt: at,
        })

        const safeUpdatedDraft = normalizeDraftStrings(updated.draft)
        const dto: DraftReplyDto = {
          reply: extracted.reply,
          draft: safeUpdatedDraft,
          draftVersion: updated.draftVersion,
          missingFields: computeMissingFields(safeUpdatedDraft),
        }
        await tx.saveIdempotency({
          scope: `conversation_msg:${conversationId}`,
          callerId: citizenId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async editDraft(
      caller: HumanCaller,
      conversationId: string,
      input: {
        draft: IntakeDraft
        expectedVersion: number
        idempotencyKey: string
      },
    ): Promise<DraftReplyDto> {
      const citizenId = assertCitizenOwner(caller)
      if (input.draft.categoryId) {
        const validCategory = await policies.getCategoryById(input.draft.categoryId)
        if (!validCategory) {
          throw new DomainError('VALIDATION', 'Unknown category identifier')
        }
      }
      const sanitizedDraft: IntakeDraft = { ...input.draft }
      const requestHash = hashRequestPayload(input)

      return store.withTransaction(async tx => {
        const existingIdem = await tx.getIdempotency(`conversation_edit:${conversationId}`, citizenId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as DraftReplyDto
        }

        const current = await tx.getConversationForUpdate(conversationId)
        if (!current) throw new DomainError('NOT_FOUND', 'Conversation not found')
        assertCitizenOwner(caller, current.citizenId)
        if (current.status !== 'OPEN') {
          throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
        }
        if (current.draftVersion !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale draft version')
        }

        const at = now().toISOString()
        // Manual citizen draft edits clear AI extraction confidence so edited drafts fail closed to HUMAN_REVIEW.
        const updated = await tx.updateDraftVersioned(
          conversationId,
          current.draftVersion,
          sanitizedDraft,
          at,
          null,
        )
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent draft update')

        const missing = computeMissingFields(updated.draft)
        const dto: DraftReplyDto = {
          reply: localizedDraftReply(updated.language, missing),
          draft: updated.draft,
          draftVersion: updated.draftVersion,
          missingFields: missing,
        }
        await tx.saveIdempotency({
          scope: `conversation_edit:${conversationId}`,
          callerId: citizenId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },

    async confirmDraft(
      caller: HumanCaller,
      conversationId: string,
      input: { draftVersion: number; idempotencyKey: string },
    ): Promise<SubmissionDto> {
      const citizenId = assertCitizenOwner(caller)
      const requestHash = hashRequestPayload(input)

      let enqueuedRunId: string | null = null
      let confirmedPolicyVersion: string | null = null
      const endConfirmSpan = tracing?.startIntakeConfirm({
        requestId: caller.requestId,
        conversationId,
        draftVersion: input.draftVersion,
      })
      const runConfirm = async (
        tx: Parameters<Parameters<ConversationStore['withTransaction']>[0]>[0],
        grievanceTx?: Parameters<typeof grievances.createGrievanceInTx>[0],
        runTx?: RunTx,
      ): Promise<SubmissionDto> => {
        // Lock the conversation row first so concurrent retries under READ COMMITTED
        // observe the winner's committed idempotency record instead of throwing 409.
        const current = await tx.getConversationForUpdate(conversationId)
        if (!current) throw new DomainError('NOT_FOUND', 'Conversation not found')
        assertCitizenOwner(caller, current.citizenId)

        const existingIdem = await tx.getIdempotency(`conversation_confirm:${conversationId}`, citizenId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as SubmissionDto
        }

        if (current.status === 'CONFIRMED') {
          throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
        }
        if (current.draftVersion !== input.draftVersion) {
          throw new DomainError('CONFLICT', 'Stale draft version')
        }
        if (!current.draft.description || !current.draft.description.trim()) {
          throw new DomainError('VALIDATION', 'Draft description is required before submission')
        }

        const grievanceInput = {
          idempotencyKey: input.idempotencyKey,
          description: current.draft.description.trim(),
          categoryId: current.draft.categoryId,
          broadLocation: current.draft.location,
          priority: current.draft.urgency,
          summary: (current.draft.title?.trim() || current.draft.description.trim()).slice(0, 140),
        }

        // Delegate grievance persistence exclusively to T06 inside the SAME DB transaction when available.
        const created = grievanceTx
          ? await grievances.createGrievanceInTx(grievanceTx, caller, grievanceInput)
          : await grievances.createGrievance(caller, grievanceInput)

        const at = now().toISOString()
        const runId = randomUUID()
        // Read category policy via the transaction-bound client when available so
        // concurrent confirms never acquire a second pool client and deadlock.
        const currentPolicy = current.draft.categoryId
          ? await (grievanceTx?.getCategoryById
              ? grievanceTx.getCategoryById(current.draft.categoryId)
              : policies.getCategoryById(current.draft.categoryId))
          : null
        confirmedPolicyVersion = currentPolicy?.policyVersion ?? null
        const checkpoint: AssignmentCheckpoint = resolveRunCheckpoint
          ? resolveRunCheckpoint(current.draft)
          : { confidence: normalizeExtractionConfidence(current.extractionConfidence) }

        const persistRun = async (rtx: RunTx) => {
          await rtx.insertRun({
            runId,
            grievanceId: created.grievanceId,
            conversationId,
            workflow: 'ASSIGNMENT',
            state: 'PENDING',
            checkpoint,
            traceId: caller.requestId,
            requestId: caller.requestId,
            policyVersion: currentPolicy?.policyVersion ?? null,
            // Scope globally-unique agent_runs.idempotency_key by conversationId so
            // different callers/conversations reusing the same UUID key never collide.
            idempotencyKey: deriveStepKey(conversationId, input.idempotencyKey),
            at,
          })
          await rtx.appendRunEvent({
            eventId: deriveStepKey(runId, 'event_intake'),
            runId,
            step: 'INTAKE',
            state: 'SUCCEEDED',
            reason: null,
            metadata: {
              draftVersion: current.draftVersion,
              policyVersion: currentPolicy?.policyVersion ?? null,
            },
            at,
          })
          enqueuedRunId = runId
        }

        if (runTx) {
          await persistRun(runTx)
        } else if (runs) {
          await runs.withTransaction(persistRun)
        }

        const updated = await tx.markConfirmedVersioned(
          conversationId,
          current.draftVersion,
          created.grievanceId,
          runId,
          at,
        )
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent confirmation conflict')

        const dto: SubmissionDto = {
          grievanceId: created.grievanceId,
          reference: created.reference,
          runId,
        }
        await tx.saveIdempotency({
          scope: `conversation_confirm:${conversationId}`,
          callerId: citizenId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 202,
          responseBody: dto,
        })
        return dto
      }

      let dto: SubmissionDto
      try {
        dto = store.withConfirmTransaction
          ? await store.withConfirmTransaction(runConfirm)
          : await store.withTransaction(tx => runConfirm(tx))
      } catch (error) {
        const errorCode = error instanceof DomainError ? error.code : 'CONFIRM_ERROR'
        endConfirmSpan?.({
          outcome: 'FAILED',
          errorCode,
          decisionSummary: `Draft confirmation failed (${errorCode})`,
        })
        throw error
      }

      endConfirmSpan?.({
        outcome: 'SUCCEEDED',
        grievanceId: dto.grievanceId,
        runId: dto.runId,
        policyVersion: confirmedPolicyVersion,
        decisionSummary: 'Citizen confirmed draft version; grievance created and run enqueued',
      })

      // Notify assignment worker only AFTER the database transaction commits.
      if (enqueuedRunId && onRunEnqueued) {
        onRunEnqueued(enqueuedRunId)
      }
      return dto
    },
  }
}

export type IntakeService = ReturnType<typeof createIntakeService>
