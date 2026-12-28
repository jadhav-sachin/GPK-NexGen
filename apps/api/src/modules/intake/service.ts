import { randomUUID } from 'node:crypto'
import type { Language, RouteResponse } from '@nivaran/contracts'
import {
  EMPTY_DRAFT,
  computeMissingFields,
  localizedDraftReply,
  type ExtractFallbackReason,
  type IntakeDraft,
  type IntakeExtractor,
} from '../../ai/intake/index.js'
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
  onExtractorFallback?: (event: ExtractorFallbackEvent) => void
  now?: () => Date
}) {
  const { store, policies, grievances, extractor, onExtractorFallback } = deps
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
      return {
        conversationId: record.conversationId,
        language: record.language,
        status: record.status,
        draft: record.draft,
        draftVersion: record.draftVersion,
        missingFields: computeMissingFields(record.draft),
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
        source: 'text' | 'transcript'
        expectedVersion: number
        idempotencyKey: string
      },
    ): Promise<DraftReplyDto> {
      const citizenId = assertCitizenOwner(caller)
      const requestHash = hashRequestPayload(input)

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
      const extracted = await extractor.extract({
        language: precheck.language,
        message: input.text,
        currentDraft: precheck.draft,
        categories,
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
        const updated = await tx.updateDraftVersioned(conversationId, current.draftVersion, extracted.draft, at)
        if (!updated) throw new DomainError('CONFLICT', 'Concurrent draft update')

        await tx.insertMessage({
          messageId: randomUUID(),
          conversationId,
          role: 'citizen',
          source: input.source,
          content: input.text,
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

        const dto: DraftReplyDto = {
          reply: extracted.reply,
          draft: updated.draft,
          draftVersion: updated.draftVersion,
          missingFields: computeMissingFields(updated.draft),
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
        const updated = await tx.updateDraftVersioned(conversationId, current.draftVersion, sanitizedDraft, at)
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

      const runConfirm = async (tx: Parameters<Parameters<ConversationStore['withTransaction']>[0]>[0], grievanceTx?: Parameters<typeof grievances.createGrievanceInTx>[0]): Promise<SubmissionDto> => {
        const existingIdem = await tx.getIdempotency(`conversation_confirm:${conversationId}`, citizenId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as SubmissionDto
        }

        const current = await tx.getConversationForUpdate(conversationId)
        if (!current) throw new DomainError('NOT_FOUND', 'Conversation not found')
        assertCitizenOwner(caller, current.citizenId)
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
          summary: current.draft.description.trim().slice(0, 140),
        }

        // Delegate grievance persistence exclusively to T06 inside the SAME DB transaction when available.
        const created = grievanceTx
          ? await grievances.createGrievanceInTx(grievanceTx, caller, grievanceInput)
          : await grievances.createGrievance(caller, grievanceInput)

        // T08a seam: runId is currently a correlation ID required by migration 000400 CHECK constraint
        // and the confirm contract; durable agent_runs persistence and FK belong strictly to T08a.
        const runId = randomUUID()

        const updated = await tx.markConfirmedVersioned(
          conversationId,
          current.draftVersion,
          created.grievanceId,
          runId,
          now().toISOString(),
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

      if (store.withConfirmTransaction) {
        return store.withConfirmTransaction(runConfirm)
      }
      return store.withTransaction(tx => runConfirm(tx))
    },
  }
}

export type IntakeService = ReturnType<typeof createIntakeService>
