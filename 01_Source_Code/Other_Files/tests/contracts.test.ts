import { describe, expect, it } from 'vitest'
import {
  analyticWindow, apiPrefix, categoryPolicy, errorEnvelope, feedback, language,
  notification, pagination, profile, routes, runEvent, workOrder,
} from '@nivaran/contracts'
import { dictionaries } from '../../Frontend/src/lib/locale.js'
import { citizen, confirmation, event } from './fixtures.js'

describe('v1 contracts', () => {
  it('keeps distinct paths, valid path IDs and an explicit asynchronous confirmation', () => {
    const keys = Object.values(routes).map(r => r.method + ' ' + r.path)
    expect(new Set(keys).size).toBe(keys.length)
    expect(routes.health.path).toBe(apiPrefix + '/health')
    expect(routes.confirm.status).toBe(202)
    expect(routes.member.params.safeParse({ id: event.runId }).success).toBe(false)
    expect(routes.confirm.input.safeParse({ draftVersion: 1 }).success).toBe(false)
    expect(routes.confirm.input.safeParse(confirmation).success).toBe(false)
    expect(routes.confirm.input.safeParse({ draftVersion: 1, idempotencyKey: event.eventId }).success).toBe(true)
  })

  it('rejects self-assigned actors, ambiguous staff profiles and injected fields', () => {
    const normal = citizen.profile
    expect(profile.safeParse({ ...normal, role: 'AI_SYSTEM' }).success).toBe(false)
    expect(profile.safeParse({ ...normal, role: 'officer' }).success).toBe(false)
    expect(routes.messages.input.safeParse({
      text: 'test only', source: 'text', expectedVersion: 1, idempotencyKey: event.runId, role: 'admin',
    }).success).toBe(false)
  })

  it('separates feedback from human closure and validates completion evidence', () => {
    expect(feedback.safeParse({ ...confirmation, decision: 'DISPUTE' }).success).toBe(true)
    expect(feedback.safeParse({ ...confirmation, resolutionVersion: 0 }).success).toBe(false)
    expect(routes.close.input.safeParse(confirmation).success).toBe(false)
    expect(workOrder.safeParse({
      workOrderId: event.runId, grievanceId: event.eventId, action: 'RESOLUTION',
      simulated: true, status: 'COMPLETED', receipt: null,
    }).success).toBe(false)
    expect(categoryPolicy.shape.sensitive.safeParse('false').success).toBe(false)
  })

  it('bounds pagination, scopes and UTC windows', () => {
    expect(pagination.parse({}).limit).toBe(20)
    expect(pagination.safeParse({ limit: 101 }).success).toBe(false)
    expect(routes.grievances.response.safeParse({ data: [], meta: { nextCursor: null } }).success).toBe(true)
    const range = { scope: 'LIVE', from: event.at, to: citizen.expiresAt }
    expect(analyticWindow.safeParse(range).success).toBe(true)
    expect(analyticWindow.safeParse({ ...range, to: event.at }).success).toBe(false)
  })

  it('rejects raw event payloads and error details', () => {
    expect(runEvent.safeParse({ ...event, prompt: 'private' }).success).toBe(false)
    expect(notification.shape.parameters.safeParse({ grievanceId: event.runId, email: 'private' }).success).toBe(false)
    expect(errorEnvelope.safeParse({ error: {
      code: 'INTERNAL', requestId: event.eventId, message: 'Failed', details: { stack: 'private' },
    } }).success).toBe(false)
  })

  it.each(language.options)('provides complete shell strings in %s', locale => {
    expect(Object.keys(dictionaries[locale]).sort()).toEqual(Object.keys(dictionaries.en).sort())
    for (const label of Object.values(dictionaries[locale])) expect(label.trim().length).toBeGreaterThan(0)
  })

  it('keeps Marathi punctuation clean and distinguishes RESOLVED from CLOSED', () => {
    expect(dictionaries.mr.intro).not.toContain('।')
    expect(dictionaries.en.status_RESOLVED).not.toBe('Resolved')
    expect(dictionaries.en.status_RESOLVED.toLowerCase()).toContain('confirmation')
    expect(routes.conversation.method).toBe('GET')
    expect(routes.resolve.input.safeParse({
      evidence: 'Receipt', resolution: 'Fixed', workOrderId: event.runId,
      expectedVersion: 1, idempotencyKey: event.eventId,
    }).success).toBe(true)
  })
})
