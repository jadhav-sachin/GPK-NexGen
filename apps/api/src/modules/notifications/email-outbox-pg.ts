import type { Pool, PoolClient } from 'pg'
import {
  buildEmailDeliveryKey,
  computeRetryBackoffMs,
  type EmailDeliveryAdapter,
} from './email-adapter.js'
import type { EmailEventKind, RenderedEmail } from './email-templates.js'

type Queryable = Pick<Pool | PoolClient, 'query'>

type ClaimedRow = {
  delivery_key: string
  recipient_email: string
  subject: string
  html_body: string
  text_body: string
  action_url: string
  privacy_redacted: boolean
  attempt_count: number
  max_attempts: number
}

/**
 * Durable PostgreSQL-backed transactional email outbox.
 * Preserves pending/retrying deliveries across restarts and uses `FOR UPDATE SKIP LOCKED`
 * so concurrent API workers never duplicate logical sends.
 */
export function createPgEmailOutbox(options: {
  readonly pool: Pool
  readonly adapter: EmailDeliveryAdapter
  readonly fromAddress: string
  readonly maxAttempts?: number
  readonly batchSize?: number
}) {
  const maxAttempts = options.maxAttempts ?? 4
  const batchSize = Math.max(1, Math.min(50, options.batchSize ?? 10))

  return {
    async enqueue(
      clientOrPool: Queryable,
      input: {
        readonly eventId: string
        readonly eventKind: EmailEventKind
        readonly reference: string
        readonly recipientId: string
        readonly cycleId?: string | number | null | undefined
        readonly to: string
        readonly rendered: RenderedEmail
      },
    ): Promise<{ readonly enqueued: boolean; readonly deliveryKey: string }> {
      const deliveryKey = buildEmailDeliveryKey({
        eventId: input.eventId,
        recipientId: input.recipientId,
        cycleId: input.cycleId,
      })
      const res = await clientOrPool.query(
        `INSERT INTO public.email_outbox (
           delivery_key, event_id, event_kind, reference, recipient_id, recipient_email,
           subject, html_body, text_body, action_url, privacy_redacted,
           status, attempt_count, max_attempts, next_attempt_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING', 0, $12, transaction_timestamp())
         ON CONFLICT (delivery_key) DO NOTHING`,
        [
          deliveryKey,
          input.eventId,
          input.eventKind,
          input.reference,
          input.recipientId,
          input.to,
          input.rendered.subject,
          input.rendered.html,
          input.rendered.text,
          input.rendered.actionUrl,
          input.rendered.privacyRedacted,
          maxAttempts,
        ],
      )
      return { enqueued: (res.rowCount ?? 0) > 0, deliveryKey }
    },

    async processPending(): Promise<{ processed: number; sent: number; simulated: number; retrying: number; failed: number }> {
      const claimedRes = await options.pool.query<ClaimedRow>(
        `UPDATE public.email_outbox
         SET status = 'PROCESSING',
             attempt_count = attempt_count + 1,
             updated_at = transaction_timestamp()
         WHERE delivery_key IN (
           SELECT delivery_key
           FROM public.email_outbox
           WHERE status IN ('PENDING', 'RETRYING')
             AND next_attempt_at <= transaction_timestamp()
           ORDER BY next_attempt_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING delivery_key, recipient_email, subject, html_body, text_body,
                   action_url, privacy_redacted, attempt_count, max_attempts`,
        [batchSize],
      )

      let sent = 0
      let simulated = 0
      let retrying = 0
      let failed = 0

      for (const row of claimedRes.rows) {
        const result = await options.adapter.send({
          deliveryKey: row.delivery_key,
          to: row.recipient_email,
          from: options.fromAddress,
          rendered: {
            subject: row.subject,
            html: row.html_body,
            text: row.text_body,
            actionUrl: row.action_url,
            privacyRedacted: row.privacy_redacted,
          },
        })

        if (result.ok) {
          const nextStatus = result.mode === 'SIMULATED' ? 'SIMULATED' : 'SENT'
          await options.pool.query(
            `UPDATE public.email_outbox
             SET status = $2,
                 provider_message_id = $3,
                 last_error = NULL,
                 updated_at = transaction_timestamp()
             WHERE delivery_key = $1`,
            [row.delivery_key, nextStatus, result.providerMessageId],
          )
          if (nextStatus === 'SIMULATED') simulated++
          else sent++
        } else if (result.retryable && row.attempt_count < row.max_attempts) {
          const backoffMs = computeRetryBackoffMs(row.attempt_count)
          await options.pool.query(
            `UPDATE public.email_outbox
             SET status = 'RETRYING',
                 last_error = $2,
                 next_attempt_at = transaction_timestamp() + ($3 * interval '1 millisecond'),
                 updated_at = transaction_timestamp()
             WHERE delivery_key = $1`,
            [row.delivery_key, result.error.slice(0, 240), backoffMs],
          )
          retrying++
        } else {
          await options.pool.query(
            `UPDATE public.email_outbox
             SET status = 'FAILED',
                 last_error = $2,
                 updated_at = transaction_timestamp()
             WHERE delivery_key = $1`,
            [row.delivery_key, result.error.slice(0, 240)],
          )
          failed++
        }
      }

      return { processed: claimedRes.rows.length, sent, simulated, retrying, failed }
    },
  }
}
