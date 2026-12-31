type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { conversationState, draftReply, errorEnvelope, submission as submissionSchema } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import {
  createFallbackIntakeExtractor,
  createGeminiIntakeExtractor,
  minimizeIdentifiersForProvider,
  normalizeExtractionConfidence,
  type IntakeExtractor,
} from '../../Backend/src/ai/intake/index.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
} from '../../Backend/src/modules/grievances/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../../Backend/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
} from '../../Backend/src/modules/policy/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 't05a-es256-key'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_ID = '33333333-3333-4333-8333-333333333333'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk: JwkWithMeta = {
  ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
  kid: KID,
  alg: 'ES256',
  use: 'sig',
}

function makeToken(userId: string) {
  const nowSec = Math.floor(Date.now() / 1000)
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' })).toString('base64url')
  const p = Buffer.from(JSON.stringify({ iss: ISSUER, aud: 'authenticated', sub: userId, exp: nowSec + 600 })).toString('base64url')
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `${h}.${p}.${sig}`
}

const profiles: TrustedProfile[] = [
  { userId: CITIZEN_A_ID, role: 'citizen', departmentId: null, canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
  { userId: CITIZEN_B_ID, role: 'citizen', departmentId: null, canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'mr' },
  { userId: OFFICER_ID, role: 'officer', departmentId: 'DEPT-01', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
]

const testCategory: CategoryPolicy = {
  categoryId: 'CAT-WATER',
  category: 'Water Supply',
  subcategory: 'Leakage',
  responsibleDepartmentId: 'DEPT-01',
  defaultAssignee: 'Water Desk',
  slaDays: 3,
  defaultPriority: 'HIGH',
  sensitive: false,
  identityHiding: false,
  autoResolutionAllowed: true,
  policyNote: 'Routine confirmation required',
  policyVersion: 'a'.repeat(64),
}

function setupHarness(extractor: IntakeExtractor) {
  const policies = createInMemoryPolicyRepository({
    categories: [testCategory],
    departments: [{
      departmentId: 'DEPT-01',
      departmentName: 'Water Supply Department',
      serviceScope: 'Water',
      jurisdictionType: 'taluka',
      jurisdictionMapping: 'Haveli, Shivaji Nagar',
      contactChannel: 'mock_webhook',
      mockWebhookId: 'MOCK-01',
      isRealContact: false,
    }],
  })
  const grievanceStore = createInMemoryGrievanceStore(policies)
  const grievances = createGrievanceService({
    store: grievanceStore,
    policies,
    dispatchAdapter: createSimulatedDispatchAdapter(),
  })
  const convStore = createInMemoryConversationStore()
  const onExtractorFallback = vi.fn()
  const intake = createIntakeService({ store: convStore, policies, grievances, extractor, onExtractorFallback })
  const auth = createAuthService({
    supabaseUrl: SUPABASE_URL,
    webOrigin: 'http://localhost:5173',
    profiles: createInMemoryProfileRepository(profiles),
    jwtVerifier: createJwtVerifier({ supabaseUrl: SUPABASE_URL, fetchJwks: async () => [publicJwk] }),
  })
  const app = createApp({ auth, domain: { policies, grievances, intake } })
  return { app, grievanceStore, convStore, policies, onExtractorFallback }
}

describe('T05a Gemini extractor malformed output & category allowlist', () => {
  it('retries once on malformed JSON then falls back safely without inventing fields', async () => {
    const generateContent = vi.fn(async () => ({ text: 'not-json {{{' }))
    const extractor = createGeminiIntakeExtractor(
      { models: { generateContent } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const result = await extractor.extract({
      language: 'mr',
      message: 'बागेजवळचा नळ कालपासून गळतोय.',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(generateContent).toHaveBeenCalledTimes(2)
    expect(result.malformedFallback).toBe(true)
    expect(result.draft.description).toBe('बागेजवळचा नळ कालपासून गळतोय.')
    expect(result.draft.categoryId).toBeNull()
    expect(result.draft.location).toBeNull()
    expect(result.draft.urgency).toBeNull()
    expect(result.reply.length).toBeGreaterThan(0)
  })

  it('drops hallucinated categoryId outside the authoritative master', async () => {
    const generateContent = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'Please confirm your location.',
        description: 'Water pipe leaking near the park',
        categoryId: 'FAKE-CAT-999',
        location: null,
        urgency: 'HIGH',
      }),
    }))
    const extractor = createGeminiIntakeExtractor(
      { models: { generateContent } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const result = await extractor.extract({
      language: 'en',
      message: 'Unseen paraphrase: tap outside the garden is pouring water since yesterday.',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(result.malformedFallback).toBe(false)
    expect(result.draft.categoryId).toBeNull()
    expect(result.draft.urgency).toBe('HIGH')
    // Hallucinated category must clear confidence to null so downstream fails closed.
    expect(result.confidence).toBeNull()
  })

  it('appends missing required details prompt when model reply forgets to ask', async () => {
    const generateContent = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'I have noted your water issue.',
        description: 'Water pipe leaking near the park',
        categoryId: 'CAT-WATER',
        location: null,
        urgency: null,
        confidence: 0.7,
      }),
    }))
    const extractor = createGeminiIntakeExtractor(
      { models: { generateContent } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const result = await extractor.extract({
      language: 'en',
      message: 'Water pipe leaking near the park',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(result.draft.title).toBe('Water pipe leaking near the park')
    expect(result.reply).toContain('I have noted your water issue.')
    expect(result.reply).toContain('broad location')
    expect(result.reply).toContain('urgency')
  })

  it('minimizes direct identifiers, passes responseJsonSchema + abortSignal + >=1024 tokens, and preserves original description', async () => {
    let capturedBody: { contents?: string; config?: { maxOutputTokens?: number; responseJsonSchema?: unknown; abortSignal?: AbortSignal } } = {}
    const generateContent = vi.fn(async (req: typeof capturedBody) => {
      capturedBody = req
      return {
        text: JSON.stringify({
          reply: 'Please confirm.',
          description: 'Water leak reported by [EMAIL] phone [PHONE]',
          categoryId: 'CAT-WATER',
          location: 'Shivaji Nagar',
          urgency: 'HIGH',
        }),
      }
    })
    const extractor = createGeminiIntakeExtractor(
      { models: { generateContent } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const rawMsg = 'Tap leaking; contact citizen@example.org or +91 9876543210 id 1234 5678 9012'
    const result = await extractor.extract({
      language: 'en',
      message: rawMsg,
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(capturedBody.contents).not.toContain('citizen@example.org')
    expect(capturedBody.contents).not.toContain('9876543210')
    expect(capturedBody.contents).not.toContain('1234 5678 9012')
    expect(capturedBody.config?.maxOutputTokens).toBeGreaterThanOrEqual(1024)
    expect(capturedBody.config?.responseJsonSchema).toBeDefined()
    expect(capturedBody.config?.abortSignal).toBeInstanceOf(AbortSignal)
    expect(result.draft.description).toBe(rawMsg)
    expect(result.malformedFallback).toBe(false)

    // D1 regression: preserve ISO dates, references & UUIDs while redacting actual phone numbers
    const mixed = minimizeIdentifiersForProvider(
      'Out since 2026-12-28 (2026-12-28 14:30, 2026/12/28, 2026-12-28T10:30:00Z), ref GRV-2026-0042, id 11111111-1111-4111-8111-111111111111; call 9876543210, +91-98765-43210, (020) 25678901, 98765 43210, mail a@b.co, visit https://example.org, aadhaar 1234 5678 9012',
    )
    expect(mixed).toContain('2026-12-28')
    expect(mixed).toContain('2026/12/28')
    expect(mixed).toContain('2026-12-28T10:30:00Z')
    expect(mixed).toContain('GRV-2026-0042')
    expect(mixed).toContain('11111111-1111-4111-8111-111111111111')
    expect(mixed).toContain('[EMAIL]')
    expect(mixed).toContain('[URL]')
    expect(mixed).toContain('[ID]')
    expect(mixed).not.toContain('9876543210')
    expect(mixed).not.toContain('98765-43210')
    expect(mixed).not.toContain('25678901')
    expect(mixed).not.toContain('98765 43210')
  })

  it('stops retrying immediately on 429 rate limit and reports timeout fallback cleanly', async () => {
    const rateLimitMock = vi.fn(async () => {
      throw Object.assign(new Error('quota exceeded'), { status: 429 })
    })
    const rlExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: rateLimitMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const rlRes = await rlExtractor.extract({
      language: 'hi',
      message: 'नल से पानी बह रहा है',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(rateLimitMock).toHaveBeenCalledTimes(1)
    expect(rlRes.malformedFallback).toBe(true)
    expect(rlRes.fallbackReason).toBe('rate_limited')

    const timeoutMock = vi.fn(async () => {
      const err = new Error('timed out')
      err.name = 'TimeoutError'
      throw err
    })
    const toExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: timeoutMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const toRes = await toExtractor.extract({
      language: 'mr',
      message: 'रस्त्यावरील दिवा बंद आहे',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(timeoutMock).toHaveBeenCalledTimes(1)
    expect(toRes.malformedFallback).toBe(true)
    expect(toRes.fallbackReason).toBe('timeout')
    expect(toRes.confidence).toBeNull()
  })

  it('propagates valid Gemini confidence, rejects out-of-range values, and never invents confidence in fallback', async () => {
    expect(normalizeExtractionConfidence(0.91)).toBe(0.91)
    expect(normalizeExtractionConfidence(0)).toBe(0)
    expect(normalizeExtractionConfidence(1)).toBe(1)
    for (const invalid of [null, undefined, -0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY, '0.9', true, {}]) {
      expect(normalizeExtractionConfidence(invalid)).toBeNull()
    }

    const validMock = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'Please confirm your draft.',
        description: 'Water leak near garden gate',
        categoryId: 'CAT-WATER',
        location: 'Shivaji Nagar',
        urgency: 'HIGH',
        confidence: 0.91,
      }),
    }))
    const okExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: validMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const ok = await okExtractor.extract({
      language: 'en',
      message: 'Water leak near garden gate in Shivaji Nagar',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(ok.malformedFallback).toBe(false)
    expect(ok.confidence).toBe(0.91)

    const outOfRangeMock = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'Please confirm.',
        description: 'Water leak',
        categoryId: 'CAT-WATER',
        location: 'Shivaji Nagar',
        urgency: 'HIGH',
        confidence: 1.5,
      }),
    }))
    const badExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: outOfRangeMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const bad = await badExtractor.extract({
      language: 'en',
      message: 'Water leak in Shivaji Nagar',
      currentDraft: { description: null, categoryId: null, location: null, urgency: null },
      categories: [testCategory],
    })
    expect(outOfRangeMock).toHaveBeenCalledTimes(2)
    expect(bad.malformedFallback).toBe(true)
    expect(bad.confidence).toBeNull()

    const fallback = createFallbackIntakeExtractor()
    const fbRes = await fallback.extract({
      language: 'en',
      message: 'Water leak in Shivaji Nagar',
      currentDraft: { description: null, categoryId: 'CAT-WATER', location: 'Shivaji Nagar', urgency: 'HIGH' },
      categories: [testCategory],
    })
    expect(fbRes.confidence).toBeNull()

    // Multi-turn carry-over: when a follow-up turn omits categoryId (null), keep prior categoryId
    // but NEVER associate the new turn's confidence with that unconfirmed previous category.
    const carryOverMock = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'Added location.',
        description: 'Water leak near park gate',
        categoryId: null,
        location: 'Shivaji Nagar',
        urgency: 'HIGH',
        confidence: 0.94,
      }),
    }))
    const carryOverExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: carryOverMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const carryOverRes = await carryOverExtractor.extract({
      language: 'en',
      message: 'It is near the park gate in Shivaji Nagar',
      currentDraft: { description: 'Water leak', categoryId: 'CAT-WATER', location: null, urgency: null },
      categories: [testCategory],
    })
    expect(carryOverRes.malformedFallback).toBe(false)
    expect(carryOverRes.draft.categoryId).toBe('CAT-WATER')
    expect(carryOverRes.confidence).toBeNull()

    // When the follow-up turn explicitly re-confirms the valid categoryId, propagate its confidence.
    const reconfirmMock = vi.fn(async () => ({
      text: JSON.stringify({
        reply: 'Confirmed details.',
        description: 'Water leak near park gate',
        categoryId: 'CAT-WATER',
        location: 'Shivaji Nagar',
        urgency: 'HIGH',
        confidence: 0.94,
      }),
    }))
    const reconfirmExtractor = createGeminiIntakeExtractor(
      { models: { generateContent: reconfirmMock } } as unknown as Parameters<typeof createGeminiIntakeExtractor>[0],
      'gemini-3.5-flash-lite',
    )
    const reconfirmRes = await reconfirmExtractor.extract({
      language: 'en',
      message: 'Yes, water pipe leak near park gate in Shivaji Nagar',
      currentDraft: { description: 'Water leak', categoryId: 'CAT-WATER', location: null, urgency: null },
      categories: [testCategory],
    })
    expect(reconfirmRes.malformedFallback).toBe(false)
    expect(reconfirmRes.draft.categoryId).toBe('CAT-WATER')
    expect(reconfirmRes.confidence).toBe(0.94)
  })
})

describe('T05a HTTP intake flow, isolation, stale confirmation & T06 delegation', () => {
  it('persists zero grievances before confirmation, enforces ownership, rejects stale versions and replays idempotent confirm', async () => {
    const extractSpy = vi.fn(async ({ message, currentDraft }: Parameters<IntakeExtractor['extract']>[0]) => {
      const hasLocation = /shivaji|park/i.test(message)
      return {
        reply: hasLocation ? 'Please confirm the draft.' : 'Please share the broad location and urgency.',
        draft: {
          description: currentDraft.description ?? message,
          categoryId: 'CAT-WATER',
          location: hasLocation ? 'Shivaji Nagar' : currentDraft.location,
          urgency: hasLocation ? 'HIGH' as const : currentDraft.urgency,
        },
        malformedFallback: false,
      }
    })
    const extractor: IntakeExtractor = { extract: extractSpy }
    const { app, grievanceStore } = setupHarness(extractor)
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1`
      const tokA = makeToken(CITIZEN_A_ID)
      const tokB = makeToken(CITIZEN_B_ID)
      const tokOfficer = makeToken(OFFICER_ID)

      // Officer cannot start citizen intake
      const officerStart = await fetch(`${base}/conversations`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokOfficer}`, 'content-type': 'application/json' },
        body: JSON.stringify({ language: 'en', idempotencyKey: randomUUID() }),
      })
      expect(officerStart.status).toBe(403)

      // Citizen A starts conversation
      const startRes = await fetch(`${base}/conversations`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ language: 'en', idempotencyKey: randomUUID() }),
      })
      expect(startRes.status).toBe(200)
      const { conversationId } = ((await startRes.json()) as { data: { conversationId: string } }).data

      // Message 1: missing location & urgency -> NO grievance written
      const msg1Key = randomUUID()
      const msg1Body = {
        text: 'कालपासून tap लीक होतोय',
        source: 'transcript',
        expectedVersion: 1,
        idempotencyKey: msg1Key,
      }
      const msg1 = await fetch(`${base}/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify(msg1Body),
      })
      expect(msg1.status).toBe(200)
      const reply1 = draftReply.parse(((await msg1.json()) as { data: unknown }).data)
      expect(reply1.draftVersion).toBe(2)
      expect(reply1.missingFields).toEqual(['location', 'urgency'])

      // Replaying identical message returns cached reply WITHOUT calling extractor again
      const msg1Replay = await fetch(`${base}/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify(msg1Body),
      })
      expect(msg1Replay.status).toBe(200)
      expect(extractSpy).toHaveBeenCalledTimes(1)

      // GET /conversations/:id allows owner recovery and denies cross-account / staff access
      const ownerGet = await fetch(`${base}/conversations/${conversationId}`, {
        headers: { authorization: `Bearer ${tokA}` },
      })
      expect(ownerGet.status).toBe(200)
      const state = conversationState.parse(((await ownerGet.json()) as { data: unknown }).data)
      expect(state.draftVersion).toBe(2)
      expect(state.messages).toHaveLength(2)
      expect(state.submission).toBeNull()

      const crossGet = await fetch(`${base}/conversations/${conversationId}`, {
        headers: { authorization: `Bearer ${tokB}` },
      })
      expect(crossGet.status).toBe(403)
      const officerGet = await fetch(`${base}/conversations/${conversationId}`, {
        headers: { authorization: `Bearer ${tokOfficer}` },
      })
      expect(officerGet.status).toBe(403)

      // Unknown categoryId on editDraft is rejected with 400 VALIDATION
      const invalidCatEdit = await fetch(`${base}/conversations/${conversationId}/draft`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          draft: {
            description: 'Water tap leaking',
            categoryId: 'NO-SUCH-CAT',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(invalidCatEdit.status).toBe(400)

      // Verify zero grievances persisted before confirmation
      const beforeConfirm = await grievanceStore.listGrievances({ citizenId: CITIZEN_A_ID, limit: 10 })
      expect(beforeConfirm.items).toHaveLength(0)

      // Citizen B cannot access or confirm Citizen A conversation
      const crossAccess = await fetch(`${base}/conversations/${conversationId}/confirm`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokB}`, 'content-type': 'application/json' },
        body: JSON.stringify({ draftVersion: 2, idempotencyKey: randomUUID() }),
      })
      expect(crossAccess.status).toBe(403)

      // Edit draft -> version 3 (citizen edits title/description/location; categoryId & urgency remain strictly AI-assigned)
      const editRes = await fetch(`${base}/conversations/${conversationId}/draft`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          draft: {
            title: 'Leaking tap near garden',
            description: 'Water tap leaking near Shivaji Nagar garden',
            categoryId: 'CAT-WATER',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          expectedVersion: 2,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(editRes.status).toBe(200)
      const reply2 = draftReply.parse(((await editRes.json()) as { data: unknown }).data)
      expect(reply2.draftVersion).toBe(3)
      expect(reply2.draft.title).toBe('Leaking tap near garden')
      expect(reply2.missingFields).toEqual([])

      // Stale confirmation (version 2 instead of 3) -> 409 CONFLICT, still ZERO grievances
      const staleConfirm = await fetch(`${base}/conversations/${conversationId}/confirm`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ draftVersion: 2, idempotencyKey: randomUUID() }),
      })
      expect(staleConfirm.status).toBe(409)
      expect(errorEnvelope.safeParse(await staleConfirm.json()).success).toBe(true)
      expect((await grievanceStore.listGrievances({ citizenId: CITIZEN_A_ID, limit: 10 })).items).toHaveLength(0)

      // Valid confirmation (version 3) -> 202 with exactly ONE grievance created via T06
      const confirmKey = randomUUID()
      const okConfirm = await fetch(`${base}/conversations/${conversationId}/confirm`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ draftVersion: 3, idempotencyKey: confirmKey }),
      })
      expect(okConfirm.status).toBe(202)
      const sub1 = submissionSchema.parse(((await okConfirm.json()) as { data: unknown }).data)

      // Replay with same key returns same receipt, still ONE grievance
      const replay = await fetch(`${base}/conversations/${conversationId}/confirm`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ draftVersion: 3, idempotencyKey: confirmKey }),
      })
      expect(replay.status).toBe(202)
      const sub2 = submissionSchema.parse(((await replay.json()) as { data: unknown }).data)
      expect(sub2).toEqual(sub1)
      expect((await grievanceStore.listGrievances({ citizenId: CITIZEN_A_ID, limit: 10 })).items).toHaveLength(1)
    } finally {
      server.close()
    }
  })

  it('does not treat a greeting like "hello" or "नमस्ते" as grievance title or description', async () => {
    const extractor = createFallbackIntakeExtractor()
    const emptyDraft = { title: null, description: null, categoryId: null, location: null, urgency: null }

    for (const greeting of ['hello', 'Hi!', 'नमस्ते', 'नमस्कार']) {
      const res = await extractor.extract({
        language: 'en',
        message: greeting,
        currentDraft: emptyDraft,
        categories: [testCategory],
      })
      expect(res.draft.title).toBeNull()
      expect(res.draft.description).toBeNull()
      expect(res.draft.categoryId).toBeNull()
      expect(res.draft.location).toBeNull()
      expect(res.draft.urgency).toBeNull()
    }
  })
})
