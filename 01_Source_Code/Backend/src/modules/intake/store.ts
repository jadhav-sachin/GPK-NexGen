import type { Pool, PoolClient } from 'pg'
import type { Language } from '@nivaran/contracts'
import { normalizeExtractionConfidence, type IntakeDraft } from '../../ai/intake/index.js'
import { createPgRunTx, type RunTx } from '../../ai/workflow/index.js'
import { createPgGrievanceTx, type GrievanceTx } from '../grievances/index.js'

export type ConversationRecord = {
  readonly conversationId: string
  readonly citizenId: string
  readonly language: Language
  readonly draft: IntakeDraft
  readonly draftVersion: number
  readonly extractionConfidence?: number | null
  readonly status: 'OPEN' | 'CONFIRMED'
  readonly grievanceId: string | null
  readonly runId: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export type MessageRecord = {
  readonly messageId: string
  readonly conversationId: string
  readonly role: 'citizen' | 'assistant'
  readonly source: 'text' | 'transcript' | 'image' | 'assistant'
  readonly content: string
  readonly createdAt: string
}

export type IntakeIdempotencyRecord = {
  readonly scope: string
  readonly callerId: string
  readonly idempotencyKey: string
  readonly requestHash: string
  readonly statusCode: number
  readonly responseBody: unknown
}

export interface ConversationTx {
  getIdempotency(scope: string, callerId: string, key: string): Promise<IntakeIdempotencyRecord | null>
  saveIdempotency(record: IntakeIdempotencyRecord): Promise<void>
  getConversationForUpdate(conversationId: string): Promise<ConversationRecord | null>
  insertConversation(record: ConversationRecord): Promise<ConversationRecord>
  updateDraftVersioned(
    conversationId: string,
    expectedVersion: number,
    draft: IntakeDraft,
    updatedAt: string,
    extractionConfidence?: number | null,
  ): Promise<ConversationRecord | null>
  markConfirmedVersioned(
    conversationId: string,
    expectedVersion: number,
    grievanceId: string,
    runId: string,
    updatedAt: string,
  ): Promise<ConversationRecord | null>
  insertMessage(message: MessageRecord): Promise<void>
}

export interface ConversationStore {
  withTransaction<T>(fn: (tx: ConversationTx) => Promise<T>): Promise<T>
  /**
   * Executes conversation confirmation and grievance persistence inside one DB transaction
   * when backed by PostgreSQL so stale draft versions or DB failures leave zero orphan rows.
   */
  withConfirmTransaction?<T>(
    fn: (tx: ConversationTx, grievanceTx: GrievanceTx | undefined, runTx?: RunTx) => Promise<T>,
  ): Promise<T>
  getConversation(conversationId: string): Promise<ConversationRecord | null>
  listOpenConversations?(citizenId: string, limit: number): Promise<ConversationRecord[]>
  getGrievanceReference?(grievanceId: string): Promise<string | null>
  listMessages(conversationId: string): Promise<MessageRecord[]>
}

export function createInMemoryConversationStore(): ConversationStore {
  let conversations = new Map<string, ConversationRecord>()
  let messages: MessageRecord[] = []
  let idempotency = new Map<string, IntakeIdempotencyRecord>()
  let txQueue: Promise<unknown> = Promise.resolve()

  return {
    withTransaction<T>(fn: (tx: ConversationTx) => Promise<T>): Promise<T> {
      const run = txQueue.then(async () => {
        const nextConv = structuredClone(conversations)
        const nextMsgs = structuredClone(messages)
        const nextIdem = structuredClone(idempotency)
        const tx: ConversationTx = {
          async getIdempotency(scope, callerId, key) {
            return nextIdem.get(`${scope}:${callerId}:${key}`) ?? null
          },
          async saveIdempotency(record) {
            nextIdem.set(`${record.scope}:${record.callerId}:${record.idempotencyKey}`, record)
          },
          async getConversationForUpdate(conversationId) {
            return nextConv.get(conversationId) ?? null
          },
          async insertConversation(record) {
            nextConv.set(record.conversationId, record)
            return record
          },
          async updateDraftVersioned(conversationId, expectedVersion, draft, updatedAt, extractionConfidence = null) {
            const existing = nextConv.get(conversationId)
            if (!existing || existing.draftVersion !== expectedVersion || existing.status !== 'OPEN') {
              return null
            }
            const updated: ConversationRecord = {
              ...existing,
              draft,
              draftVersion: existing.draftVersion + 1,
              extractionConfidence: normalizeExtractionConfidence(extractionConfidence),
              updatedAt,
            }
            nextConv.set(conversationId, updated)
            return updated
          },
          async markConfirmedVersioned(conversationId, expectedVersion, grievanceId, runId, updatedAt) {
            const existing = nextConv.get(conversationId)
            if (!existing || existing.draftVersion !== expectedVersion || existing.status !== 'OPEN') {
              return null
            }
            const updated: ConversationRecord = {
              ...existing,
              status: 'CONFIRMED',
              grievanceId,
              runId,
              updatedAt,
            }
            nextConv.set(conversationId, updated)
            return updated
          },
          async insertMessage(message) {
            nextMsgs.push(message)
          },
        }
        const result = await fn(tx)
        conversations = nextConv
        messages = nextMsgs
        idempotency = nextIdem
        return result
      })
      txQueue = run.catch(() => {})
      return run
    },

    async getConversation(conversationId) {
      const found = conversations.get(conversationId)
      return found ? structuredClone(found) : null
    },

    async listOpenConversations(citizenId, limit) {
      return [...conversations.values()]
        .filter(c => c.citizenId === citizenId && c.status === 'OPEN')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map(c => structuredClone(c))
    },

    async listMessages(conversationId) {
      return structuredClone(messages.filter(m => m.conversationId === conversationId))
    },
  }
}

type ConversationRow = {
  conversation_id: string
  citizen_id: string
  language: Language
  draft: IntakeDraft
  draft_version: number
  extraction_confidence?: number | null
  status: 'OPEN' | 'CONFIRMED'
  grievance_id: string | null
  run_id: string | null
  created_at: Date | string
  updated_at: Date | string
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

function mapConversation(row: ConversationRow): ConversationRecord {
  return {
    conversationId: row.conversation_id,
    citizenId: row.citizen_id,
    language: row.language,
    draft: row.draft,
    draftVersion: row.draft_version,
    extractionConfidence: normalizeExtractionConfidence(row.extraction_confidence),
    status: row.status,
    grievanceId: row.grievance_id,
    runId: row.run_id,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

export function createPgConversationStore(pool: Pool): ConversationStore {
  function buildTx(client: PoolClient): ConversationTx {
    return {
      async getIdempotency(scope, callerId, key) {
        const res = await client.query<{
          scope: string
          caller_id: string
          idempotency_key: string
          request_hash: string
          status_code: number
          response_body: unknown
        }>(
          `SELECT scope, caller_id, idempotency_key, request_hash, status_code, response_body
           FROM public.operation_idempotency
           WHERE scope = $1 AND caller_id = $2 AND idempotency_key = $3`,
          [scope, callerId, key],
        )
        const row = res.rows[0]
        if (!row) return null
        return {
          scope: row.scope,
          callerId: row.caller_id,
          idempotencyKey: row.idempotency_key,
          requestHash: row.request_hash,
          statusCode: row.status_code,
          responseBody: row.response_body,
        }
      },
      async saveIdempotency(record) {
        await client.query(
          `INSERT INTO public.operation_idempotency
             (scope, caller_id, idempotency_key, request_hash, status_code, response_body)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (scope, caller_id, idempotency_key) DO NOTHING`,
          [
            record.scope,
            record.callerId,
            record.idempotencyKey,
            record.requestHash,
            record.statusCode,
            JSON.stringify(record.responseBody),
          ],
        )
      },
      async getConversationForUpdate(conversationId) {
        const res = await client.query<ConversationRow>(
          'SELECT * FROM public.conversations WHERE conversation_id = $1 FOR UPDATE',
          [conversationId],
        )
        const row = res.rows[0]
        return row ? mapConversation(row) : null
      },
      async insertConversation(record) {
        const res = await client.query<ConversationRow>(
          `INSERT INTO public.conversations (
             conversation_id, citizen_id, language, draft, draft_version, extraction_confidence, status, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            record.conversationId,
            record.citizenId,
            record.language,
            JSON.stringify(record.draft),
            record.draftVersion,
            normalizeExtractionConfidence(record.extractionConfidence),
            record.status,
            record.createdAt,
            record.updatedAt,
          ],
        )
        return mapConversation(res.rows[0]!)
      },
      async updateDraftVersioned(conversationId, expectedVersion, draft, updatedAt, extractionConfidence = null) {
        const res = await client.query<ConversationRow>(
          `UPDATE public.conversations
           SET draft = $3::jsonb, draft_version = draft_version + 1, extraction_confidence = $5, updated_at = $4
           WHERE conversation_id = $1 AND draft_version = $2 AND status = 'OPEN'
           RETURNING *`,
          [
            conversationId,
            expectedVersion,
            JSON.stringify(draft),
            updatedAt,
            normalizeExtractionConfidence(extractionConfidence),
          ],
        )
        const row = res.rows[0]
        return row ? mapConversation(row) : null
      },
      async markConfirmedVersioned(conversationId, expectedVersion, grievanceId, runId, updatedAt) {
        const res = await client.query<ConversationRow>(
          `UPDATE public.conversations
           SET status = 'CONFIRMED', grievance_id = $3, run_id = $4, updated_at = $5
           WHERE conversation_id = $1 AND draft_version = $2 AND status = 'OPEN'
           RETURNING *`,
          [conversationId, expectedVersion, grievanceId, runId, updatedAt],
        )
        const row = res.rows[0]
        return row ? mapConversation(row) : null
      },
      async insertMessage(message) {
        await client.query(
          `INSERT INTO public.messages (message_id, conversation_id, role, source, content, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [message.messageId, message.conversationId, message.role, message.source, message.content, message.createdAt],
        )
      },
    }
  }

  return {
    async withTransaction<T>(fn: (tx: ConversationTx) => Promise<T>): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const result = await fn(buildTx(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },
    async withConfirmTransaction<T>(
      fn: (tx: ConversationTx, grievanceTx: GrievanceTx | undefined, runTx?: RunTx) => Promise<T>,
    ): Promise<T> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        const result = await fn(buildTx(client), createPgGrievanceTx(client), createPgRunTx(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },
    async getGrievanceReference(grievanceId) {
      const res = await pool.query<{ reference: string }>(
        'SELECT reference FROM public.grievances WHERE grievance_id = $1',
        [grievanceId],
      )
      return res.rows[0]?.reference ?? null
    },
    async getConversation(conversationId) {
      const res = await pool.query<ConversationRow>(
        'SELECT * FROM public.conversations WHERE conversation_id = $1',
        [conversationId],
      )
      const row = res.rows[0]
      return row ? mapConversation(row) : null
    },
    async listOpenConversations(citizenId, limit) {
      const res = await pool.query<ConversationRow>(
        `SELECT * FROM public.conversations
         WHERE citizen_id = $1 AND status = 'OPEN'
         ORDER BY updated_at DESC
         LIMIT $2`,
        [citizenId, limit],
      )
      return res.rows.map(mapConversation)
    },
    async listMessages(conversationId) {
      const res = await pool.query<{
        message_id: string
        conversation_id: string
        role: 'citizen' | 'assistant'
        source: 'text' | 'transcript' | 'assistant'
        content: string
        created_at: Date | string
      }>(
        'SELECT * FROM public.messages WHERE conversation_id = $1 ORDER BY created_at ASC',
        [conversationId],
      )
      return res.rows.map(r => ({
        messageId: r.message_id,
        conversationId: r.conversation_id,
        role: r.role,
        source: r.source,
        content: r.content,
        createdAt: iso(r.created_at),
      }))
    },
  }
}
