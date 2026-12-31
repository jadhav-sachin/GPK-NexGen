import { createHash } from 'node:crypto'
import type { EmailEventKind, RenderedEmail } from './email-templates.js'

export type EmailDeliveryStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SENT'
  | 'RETRYING'
  | 'FAILED'
  | 'SIMULATED'

export type EmailSendRequest = {
  readonly deliveryKey: string
  readonly to: string
  readonly from: string
  readonly rendered: RenderedEmail
}

export type EmailSendResult =
  | { readonly ok: true; readonly mode: 'SIMULATED' | 'RESEND'; readonly providerMessageId: string }
  | { readonly ok: false; readonly retryable: boolean; readonly error: string }

export interface EmailDeliveryAdapter {
  readonly mode: 'SIMULATED' | 'RESEND'
  send(req: EmailSendRequest): Promise<EmailSendResult>
}

export function buildEmailDeliveryKey(input: {
  readonly eventId: string
  readonly recipientId: string
  readonly cycleId?: string | number | null | undefined
}): string {
  const raw = [input.eventId, input.recipientId, 'EMAIL', input.cycleId ?? 'default'].join(':')
  return createHash('sha256').update(raw).digest('hex').slice(0, 32)
}

export function computeRetryBackoffMs(attempt: number, baseMs = 1000, maxMs = 60_000): number {
  const safeAttempt = Math.max(1, Math.floor(attempt))
  return Math.min(maxMs, baseMs * 2 ** (safeAttempt - 1))
}

export function createSimulatedEmailAdapter(
  sink?: Array<EmailSendRequest & { readonly providerMessageId: string }>,
): EmailDeliveryAdapter {
  return {
    mode: 'SIMULATED',
    async send(req) {
      const providerMessageId = `sim-email-${req.deliveryKey.slice(0, 12)}`
      sink?.push({ ...req, providerMessageId })
      return { ok: true, mode: 'SIMULATED', providerMessageId }
    },
  }
}

export function createResendEmailAdapter(options: {
  readonly apiKey: string
  readonly fetchImpl?: typeof fetch
}): EmailDeliveryAdapter {
  const fetchFn = options.fetchImpl ?? fetch
  return {
    mode: 'RESEND',
    async send(req) {
      try {
        const res = await fetchFn('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': req.deliveryKey,
          },
          body: JSON.stringify({
            from: req.from,
            to: [req.to],
            subject: req.rendered.subject,
            html: req.rendered.html,
            text: req.rendered.text,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { id?: unknown }
          return {
            ok: true,
            mode: 'RESEND',
            providerMessageId: typeof data.id === 'string' && data.id ? data.id : `resend-${req.deliveryKey.slice(0, 12)}`,
          }
        }
        const retryable = res.status === 429 || res.status >= 500
        return { ok: false, retryable, error: `Provider returned HTTP ${res.status}` }
      } catch {
        return { ok: false, retryable: true, error: 'Email provider network error' }
      }
    },
  }
}

export function createEmailAdapterFromEnv(env: NodeJS.ProcessEnv): {
  readonly adapter: EmailDeliveryAdapter
  readonly fromAddress: string
} {
  const mode = (env.EMAIL_MODE ?? 'simulated').trim().toLowerCase()
  const fromAddress = (env.EMAIL_FROM ?? 'nivaran-demo@example.invalid').trim()
  const apiKey = (env.RESEND_API_KEY ?? '').trim()
  if (mode === 'resend' && apiKey && env.EMAIL_FROM?.trim()) {
    return { adapter: createResendEmailAdapter({ apiKey }), fromAddress }
  }
  return { adapter: createSimulatedEmailAdapter(), fromAddress }
}

export type EmailOutboxEntry = {
  readonly deliveryKey: string
  readonly eventId: string
  readonly eventKind: EmailEventKind
  readonly reference: string
  readonly recipientId: string
  readonly to: string
  readonly rendered: RenderedEmail
  status: EmailDeliveryStatus
  attemptCount: number
  maxAttempts: number
  nextAttemptAtMs: number
  providerMessageId: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

/**
 * Concurrency-safe, idempotent in-process email outbox worker supporting bounded
 * exponential backoff and simulation/provider delivery modes.
 */
export function createEmailOutbox(options: {
  readonly adapter: EmailDeliveryAdapter
  readonly fromAddress: string
  readonly maxAttempts?: number
  readonly now?: () => number
}) {
  const records = new Map<string, EmailOutboxEntry>()
  const maxAttempts = options.maxAttempts ?? 4
  const now = options.now ?? (() => Date.now())

  return {
    enqueue(input: {
      readonly eventId: string
      readonly eventKind: EmailEventKind
      readonly reference: string
      readonly recipientId: string
      readonly cycleId?: string | number | null | undefined
      readonly to: string
      readonly rendered: RenderedEmail
    }): { readonly enqueued: boolean; readonly deliveryKey: string } {
      const deliveryKey = buildEmailDeliveryKey({
        eventId: input.eventId,
        recipientId: input.recipientId,
        cycleId: input.cycleId,
      })
      if (records.has(deliveryKey)) {
        return { enqueued: false, deliveryKey }
      }
      const ts = new Date(now()).toISOString()
      records.set(deliveryKey, {
        deliveryKey,
        eventId: input.eventId,
        eventKind: input.eventKind,
        reference: input.reference,
        recipientId: input.recipientId,
        to: input.to,
        rendered: input.rendered,
        status: 'PENDING',
        attemptCount: 0,
        maxAttempts,
        nextAttemptAtMs: now(),
        providerMessageId: null,
        lastError: null,
        createdAt: ts,
        updatedAt: ts,
      })
      return { enqueued: true, deliveryKey }
    },

    async processPending(): Promise<{ processed: number; sent: number; simulated: number; retrying: number; failed: number }> {
      const currentMs = now()
      let processed = 0
      let sent = 0
      let simulated = 0
      let retrying = 0
      let failed = 0

      // Claim eligible rows synchronously before awaiting provider I/O to prevent duplicate concurrent sends.
      const claimed: EmailOutboxEntry[] = []
      for (const entry of records.values()) {
        if ((entry.status === 'PENDING' || entry.status === 'RETRYING') && entry.nextAttemptAtMs <= currentMs) {
          entry.status = 'PROCESSING'
          entry.attemptCount += 1
          entry.updatedAt = new Date(now()).toISOString()
          claimed.push(entry)
        }
      }

      for (const entry of claimed) {
        processed++
        const result = await options.adapter.send({
          deliveryKey: entry.deliveryKey,
          to: entry.to,
          from: options.fromAddress,
          rendered: entry.rendered,
        })
        entry.updatedAt = new Date(now()).toISOString()
        if (result.ok) {
          entry.providerMessageId = result.providerMessageId
          entry.lastError = null
          if (result.mode === 'SIMULATED') {
            entry.status = 'SIMULATED'
            simulated++
          } else {
            entry.status = 'SENT'
            sent++
          }
        } else if (result.retryable && entry.attemptCount < entry.maxAttempts) {
          entry.status = 'RETRYING'
          entry.lastError = result.error
          entry.nextAttemptAtMs = now() + computeRetryBackoffMs(entry.attemptCount)
          retrying++
        } else {
          entry.status = 'FAILED'
          entry.lastError = result.error
          failed++
        }
      }

      return { processed, sent, simulated, retrying, failed }
    },

    get(deliveryKey: string): EmailOutboxEntry | undefined {
      return records.get(deliveryKey)
    },

    list(): EmailOutboxEntry[] {
      return [...records.values()]
    },
  }
}
