import { generateKeyPairSync, randomUUID, sign, type JsonWebKey } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { draftReply, errorEnvelope, submission as submissionSchema } from '@nivaran/contracts'
import { createApp } from '../apps/api/src/app.js'
import {
  createGeminiIntakeExtractor,
  type IntakeExtractor,
} from '../apps/api/src/ai/intake/index.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../apps/api/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../apps/api/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
} from '../apps/api/src/modules/grievances/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../apps/api/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
} from '../apps/api/src/modules/policy/index.js'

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
  const grievanceStore = createInMemoryGrievanceStore()
  const grievances = createGrievanceService({
    store: grievanceStore,
    policies,
    dispatchAdapter: createSimulatedDispatchAdapter(),
  })
  const convStore = createInMemoryConversationStore()
  const intake = createIntakeService({ store: convStore, policies, grievances, extractor })
  const auth = createAuthService({
    supabaseUrl: SUPABASE_URL,
    webOrigin: 'http://localhost:5173',
    profiles: createInMemoryProfileRepository(profiles),
    jwtVerifier: createJwtVerifier({ supabaseUrl: SUPABASE_URL, fetchJwks: async () => [publicJwk] }),
  })
  const app = createApp({ auth, domain: { policies, grievances, intake } })
  return { app, grievanceStore, convStore, policies }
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
  })
})

describe('T05a HTTP intake flow, isolation, stale confirmation & T06 delegation', () => {
  it('persists zero grievances before confirmation, enforces ownership, rejects stale versions and replays idempotent confirm', async () => {
    const extractor: IntakeExtractor = {
      async extract({ message, currentDraft }) {
        const hasLocation = /shivaji|park/i.test(message)
        return {
          reply: hasLocation ? 'Please confirm the draft.' : 'Please share the broad location and urgency.',
          draft: {
            description: currentDraft.description ?? message,
            categoryId: 'CAT-WATER',
            location: hasLocation ? 'Shivaji Nagar' : currentDraft.location,
            urgency: hasLocation ? 'HIGH' : currentDraft.urgency,
          },
          malformedFallback: false,
        }
      },
    }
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
      const msg1 = await fetch(`${base}/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          text: 'कालपासून tap लीक होतोय',
          source: 'transcript',
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(msg1.status).toBe(200)
      const reply1 = draftReply.parse(((await msg1.json()) as { data: unknown }).data)
      expect(reply1.draftVersion).toBe(2)
      expect(reply1.missingFields).toEqual(['location', 'urgency'])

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

      // Edit draft -> version 3 (also drops unknown category)
      const editRes = await fetch(`${base}/conversations/${conversationId}/draft`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          draft: {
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
})
