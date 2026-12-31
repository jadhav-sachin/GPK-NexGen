import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  buildEmailDeliveryKey,
  buildSafeDeepLink,
  computeRetryBackoffMs,
  createEmailAdapterFromEnv,
  createEmailOutbox,
  createResendEmailAdapter,
  createSimulatedEmailAdapter,
  escapeHtml,
  renderTransactionalEmail,
  sanitizeHeaderValue,
  type EmailSendRequest,
} from '../../Backend/src/modules/notifications/index.js'

const WEB_ORIGIN = 'https://nivaran.example.org'

describe('Phase 04 — Multilingual Safe Email Templates', () => {
  it('renders English, Hindi, and Marathi templates with English fallback', () => {
    const en = renderTransactionalEmail({
      event: 'grievance.resolved',
      locale: 'en',
      webOrigin: WEB_ORIGIN,
      recipientFirstName: 'Asha',
      reference: 'WS-26-00A7K2',
      departmentName: 'Water Supply',
      statusLabel: 'Awaiting your confirmation',
      dateLabel: '31 Dec 2026',
      actionPath: '/citizen/grievances/11111111-1111-4111-8111-111111111111',
      simulated: true,
    })
    expect(en.subject).toBe('Your grievance WS-26-00A7K2 is ready for review')
    expect(en.html).toContain('Review Resolution &amp; Give Feedback')
    expect(en.text).toContain('Dear Asha,')
    expect(en.text).toContain('Simulated department actions')

    const hi = renderTransactionalEmail({
      event: 'grievance.resolved',
      locale: 'hi',
      webOrigin: WEB_ORIGIN,
      reference: 'WS-26-00A7K2',
      actionPath: '/citizen/grievances/111',
    })
    expect(hi.subject).toContain('समीक्षा')
    expect(hi.html).toContain('lang="hi"')

    const mr = renderTransactionalEmail({
      event: 'grievance.resolved',
      locale: 'mr',
      webOrigin: WEB_ORIGIN,
      reference: 'WS-26-00A7K2',
      actionPath: '/citizen/grievances/111',
    })
    expect(mr.subject).toContain('आढाव्यासाठी')
    expect(mr.html).toContain('lang="mr"')

    const fallback = renderTransactionalEmail({
      event: 'grievance.submitted',
      locale: 'fr',
      webOrigin: WEB_ORIGIN,
      reference: 'WS-26-00A7K2',
      actionPath: '/citizen/grievances/111',
    })
    expect(fallback.subject).toBe('Grievance WS-26-00A7K2 submitted')
  })

  it('redacts department, name, due date, and summary for sensitive/identity-hiding cases', () => {
    const email = renderTransactionalEmail({
      event: 'grievance.resolved',
      locale: 'en',
      webOrigin: WEB_ORIGIN,
      recipientFirstName: 'Protected Name',
      reference: 'GN-26-99X1Z2',
      departmentName: 'District Women Support Cell',
      summaryText: 'Confidential safety details',
      dueDateLabel: '1 Jan 2027',
      sensitive: true,
      identityHiding: true,
      actionPath: '/citizen/grievances/222',
    })
    expect(email.privacyRedacted).toBe(true)
    expect(email.subject).toBe('Action required: update on GN-26-99X1Z2')
    expect(email.html).not.toContain('Protected Name')
    expect(email.html).not.toContain('District Women Support Cell')
    expect(email.html).not.toContain('Confidential safety details')
    expect(email.text).not.toContain('1 Jan 2027')
  })

  it('escapes HTML, strips CRLF header injection, and blocks open redirect deep links', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(sanitizeHeaderValue('WS-26-00A7K2\r\nBcc: attacker@evil.example')).toBe('WS-26-00A7K2 Bcc: attacker@evil.example')
    expect(buildSafeDeepLink(WEB_ORIGIN, '//evil.example/steal')).toBe(`${WEB_ORIGIN}/citizen`)
    expect(buildSafeDeepLink(WEB_ORIGIN, 'https://evil.example/steal')).toBe(`${WEB_ORIGIN}/citizen`)
    expect(buildSafeDeepLink(WEB_ORIGIN, '/citizen/grievances/abc')).toBe(`${WEB_ORIGIN}/citizen/grievances/abc`)
  })

  it('renders Phase 03 collective feedback email without citizen PII', () => {
    const rendered = renderTransactionalEmail({
      event: 'incident.collectiveFeedback',
      locale: 'en',
      webOrigin: WEB_ORIGIN,
      reference: 'INC-101',
      departmentName: 'Water Supply',
      summaryText: 'Of 17 responding citizens, 11 reported unresolved service (64.7%).',
      collectiveStats: {
        respondents: 17,
        failed: 11,
        failureRatePct: 64.7,
        reviewLevel: 'SENIOR_INTERVENTION',
      },
      actionPath: '/officer/incidents',
    })
    expect(rendered.subject).toContain('INC-101')
    expect(rendered.html).toContain('11/17 (64.7%)')
    expect(rendered.html).toContain('SENIOR_INTERVENTION')
    expect(rendered.html).toContain('Review Incident')
  })
})

describe('Phase 04 — Email Adapter, Idempotency & Outbox Reliability', () => {
  it('defaults to SIMULATED mode with zero network calls', async () => {
    const { adapter } = createEmailAdapterFromEnv({})
    expect(adapter.mode).toBe('SIMULATED')

    const sink: Array<EmailSendRequest & { readonly providerMessageId: string }> = []
    const outbox = createEmailOutbox({ adapter: createSimulatedEmailAdapter(sink), fromAddress: 'demo@example.invalid' })
    const rendered = renderTransactionalEmail({
      event: 'grievance.submitted',
      webOrigin: WEB_ORIGIN,
      reference: 'WS-26-00A7K2',
      actionPath: '/citizen/grievances/1',
      simulated: true,
    })

    const eventId = randomUUID()
    const first = outbox.enqueue({
      eventId,
      eventKind: 'grievance.submitted',
      reference: 'WS-26-00A7K2',
      recipientId: 'citizen-1',
      to: 'citizen@example.invalid',
      rendered,
    })
    const duplicate = outbox.enqueue({
      eventId,
      eventKind: 'grievance.submitted',
      reference: 'WS-26-00A7K2',
      recipientId: 'citizen-1',
      to: 'citizen@example.invalid',
      rendered,
    })
    expect(first.enqueued).toBe(true)
    expect(duplicate.enqueued).toBe(false)
    expect(duplicate.deliveryKey).toBe(first.deliveryKey)

    // Concurrent workers only send once due to synchronous PROCESSING claim.
    const [r1, r2] = await Promise.all([outbox.processPending(), outbox.processPending()])
    expect(r1.simulated + r2.simulated).toBe(1)
    expect(sink).toHaveLength(1)
    expect(outbox.get(first.deliveryKey)?.status).toBe('SIMULATED')
  })

  it('produces distinct delivery keys for separate genuine reopenings (v1 vs v2)', () => {
    const k1 = buildEmailDeliveryKey({ eventId: 'evt-1', recipientId: 'c-1', cycleId: 1 })
    const k2 = buildEmailDeliveryKey({ eventId: 'evt-1', recipientId: 'c-1', cycleId: 2 })
    expect(k1).not.toBe(k2)
    expect(k1).toBe(buildEmailDeliveryKey({ eventId: 'evt-1', recipientId: 'c-1', cycleId: 1 }))
  })

  it('retries transient Resend failures with bounded exponential backoff and sends Idempotency-Key', async () => {
    expect(computeRetryBackoffMs(1, 1000, 60_000)).toBe(1000)
    expect(computeRetryBackoffMs(2, 1000, 60_000)).toBe(2000)
    expect(computeRetryBackoffMs(10, 1000, 60_000)).toBe(60_000)

    let clockMs = 1_000_000
    const mockFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'msg_123' }), { status: 200 }))

    const adapter = createResendEmailAdapter({ apiKey: 're_test_key', fetchImpl: mockFetch })
    const outbox = createEmailOutbox({
      adapter,
      fromAddress: 'noreply@nivaran.example.org',
      maxAttempts: 3,
      now: () => clockMs,
    })
    const rendered = renderTransactionalEmail({
      event: 'grievance.assigned',
      webOrigin: WEB_ORIGIN,
      reference: 'WS-26-00A7K2',
      actionPath: '/citizen/grievances/1',
    })
    const { deliveryKey } = outbox.enqueue({
      eventId: 'evt-retry',
      eventKind: 'grievance.assigned',
      reference: 'WS-26-00A7K2',
      recipientId: 'c-1',
      to: 'citizen@example.org',
      rendered,
    })

    const attempt1 = await outbox.processPending()
    expect(attempt1.retrying).toBe(1)
    expect(outbox.get(deliveryKey)?.status).toBe('RETRYING')

    // Too soon -> backoff skips send
    const skipped = await outbox.processPending()
    expect(skipped.processed).toBe(0)

    // Advance past backoff -> succeeds and passes Idempotency-Key header
    clockMs += 2000
    const attempt2 = await outbox.processPending()
    expect(attempt2.sent).toBe(1)
    expect(outbox.get(deliveryKey)?.status).toBe('SENT')
    expect(outbox.get(deliveryKey)?.providerMessageId).toBe('msg_123')
    const secondCallInit = mockFetch.mock.calls[1]?.[1]
    expect((secondCallInit?.headers as Record<string, string>)?.['Idempotency-Key']).toBe(deliveryKey)
  })
})
