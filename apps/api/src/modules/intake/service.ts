import { randomUUID } from 'node:crypto'
import type { Language, RouteResponse } from '@nivaran/contracts'
import {
  EMPTY_DRAFT,
  computeMissingFields,
  localizedDraftReply,
  type IntakeDraft,
  type IntakeExtractor,
} from '../../ai/intake/index.js'
import type { GrievanceService, HumanCaller } from '../grievances/index.js'
import { DomainError, hashRequestPayload, type PolicyRepository } from '../policy/index.js'
import type { ConversationStore } from './store.js'

type ConversationDto = RouteResponse<'conversations'>['data']
type DraftReplyDto = RouteResponse<'messages'>['data']
type SubmissionDto = RouteResponse<'confirm'>['data']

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
  now?: () => Date
}) {
  const { store, policies, grievances, extractor } = deps
  const now = deps.now ?? (() => new Date())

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
      const { items: categories } = await policies.listCategories({ limit: 100 })
      const extracted = await extractor.extract({
        language: precheck.language,
        message: input.text,
        currentDraft: precheck.draft,
        categories,
      })
      const requestHash = hashRequestPayload(input)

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
      const validCategory = input.draft.categoryId
        ? await policies.getCategoryById(input.draft.categoryId)
        : null
      const sanitizedDraft: IntakeDraft = {
        ...input.draft,
        categoryId: validCategory ? validCategory.categoryId : null,
      }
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
      const precheck = await store.getConversation(conversationId)
      if (!precheck) throw new DomainError('NOT_FOUND', 'Conversation not found')
      assertCitizenOwner(caller, precheck.citizenId)

      if (precheck.status === 'CONFIRMED' && precheck.grievanceId && precheck.runId) {
        // Idempotent replay of confirmed conversation returns same submission receipt.
        const replayHash = hashRequestPayload(input)
        const existingIdem = await store.withTransaction(tx =>
          tx.getIdempotency(`conversation_confirm:${conversationId}`, citizenId, input.idempotencyKey),
        )
        if (existingIdem) {
          if (existingIdem.requestHash !== replayHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as SubmissionDto
        }
        throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
      }

      if (precheck.draftVersion !== input.draftVersion) {
        throw new DomainError('CONFLICT', 'Stale draft version')
      }
      if (!precheck.draft.description || !precheck.draft.description.trim()) {
        throw new DomainError('VALIDATION', 'Draft description is required before submission')
      }

      const requestHash = hashRequestPayload(input)
      // Delegate grievance persistence EXCLUSIVELY to T06!
      const created = await grievances.createGrievance(caller, {
        idempotencyKey: input.idempotencyKey,
        description: precheck.draft.description.trim(),
        categoryId: precheck.draft.categoryId,
        broadLocation: precheck.draft.location,
        priority: precheck.draft.urgency,
        summary: precheck.draft.description.trim().slice(0, 140),
      })

      const runId = randomUUID()

      return store.withTransaction(async tx => {
        const existingIdem = await tx.getIdempotency(`conversation_confirm:${conversationId}`, citizenId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as SubmissionDto
        }

        const current = await tx.getConversationForUpdate(conversationId)
        if (!current) throw new DomainError('NOT_FOUND', 'Conversation not found')
        if (current.status === 'CONFIRMED' && current.grievanceId && current.runId) {
          throw new DomainError('CONFLICT', 'Conversation has already been confirmed')
        }
        if (current.draftVersion !== input.draftVersion) {
          throw new DomainError('CONFLICT', 'Stale draft version')
        }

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
      })
    },
  }
}

export type IntakeService = ReturnType<typeof createIntakeService>
