import { randomUUID } from 'node:crypto'
import { feedback, runEvent, session } from '@nivaran/contracts'

// Test-only, parsed through the exported schemas instead of independent DTOs.
export const citizen = session.parse({
  profile: { role: 'citizen', userId: randomUUID(), departmentId: null },
  expiresAt: '2026-12-27T13:00:00Z',
})
export const confirmation = feedback.parse({
  resolutionVersion: 1, decision: 'CONFIRM', idempotencyKey: randomUUID(),
})
export const event = runEvent.parse({
  eventId: randomUUID(), runId: randomUUID(), sequence: 1, step: 'POLICY',
  at: '2026-12-27T12:00:00Z', state: 'REVIEW', reason: 'UNKNOWN_POLICY', evidenceIds: [],
})
