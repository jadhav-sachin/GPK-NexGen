type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import { createInMemoryRunStore } from '../../Backend/src/ai/workflow/index.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import {
  createAnalyticsService,
  createInMemoryAnalyticsStore,
} from '../../Backend/src/modules/analytics/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
} from '../../Backend/src/modules/grievances/index.js'
import { createFallbackIntakeExtractor } from '../../Backend/src/ai/intake/index.js'
import {
  createInMemoryConversationStore,
  createIntakeService,
} from '../../Backend/src/modules/intake/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'
import {
  createInMemorySilentCitizenStore,
  createSilentCitizenService,
  type SilentCandidate,
} from '../../Backend/src/modules/silent-citizens/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 'x05-key'

const CITIZEN_A = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B = '11111111-1111-4111-8111-222222222222'
const OFFICER_D1 = '22222222-2222-4222-8222-111111111111'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
const POLICY_V1 = 'a'.repeat(64)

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
  const p = Buffer.from(
    JSON.stringify({ iss: ISSUER, aud: 'authenticated', sub: userId, exp: nowSec + 600 }),
  ).toString('base64url')
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `${h}.${p}.${sig}`
}

function makeProfile(userId: string, role: TrustedProfile['role'], departmentId: string | null): TrustedProfile {
  if (role === 'officer') {
    return {
      userId,
      role: 'officer',
      departmentId: departmentId ?? 'D001',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    }
  }
  if (role === 'admin') {
    return {
      userId,
      role: 'admin',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: true,
      canAccessProtectedIdentity: true,
    }
  }
  return {
    userId,
    role: 'citizen',
    departmentId: null,
    active: true,
    preferredLanguage: 'en',
    canReviewUnassigned: false,
    canAccessProtectedIdentity: false,
  }
}

function makeCategory(): CategoryPolicy {
  return {
    categoryId: 'C001',
    category: 'Roads',
    subcategory: 'Pothole',
    responsibleDepartmentId: 'D001',
    defaultAssignee: 'Road Duty Officer (Demo)',
    slaDays: 5,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Standard road policy',
    policyVersion: POLICY_V1,
  }
}

function makeDept(id: string, name: string): DepartmentDetail {
  return {
    departmentId: id,
    departmentName: name,
    serviceScope: 'Civic infrastructure',
    jurisdictionType: 'district',
    jurisdictionMapping: 'Nanded',
    contactChannel: 'webhook_mock',
    mockWebhookId: `wh-${id.toLowerCase()}`,
    isRealContact: false,
  }
}

async function withServer(app: ReturnType<typeof createApp>, fn: (baseUrl: string) => Promise<void>) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address() as { port: number }
  try {
    await fn(`http://127.0.0.1:${addr.port}`)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

describe('X05 Silent Citizens, Draft Resume, Retry Reconciliation & Server-Side Analytics', () => {
  it('lists open citizen drafts, guarantees 1 grievance on retry, reconciles via GET /conversations/:id, scans silent citizens, and serves analytics', async () => {
    const profiles = createInMemoryProfileRepository([
      makeProfile(CITIZEN_A, 'citizen', null),
      makeProfile(CITIZEN_B, 'citizen', null),
      makeProfile(OFFICER_D1, 'officer', 'D001'),
      makeProfile(ADMIN_ID, 'admin', null),
    ])
    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: 'http://localhost:5173',
      profiles,
      allowedRecoveryEmails: new Set(),
      jwtVerifier: createJwtVerifier({ supabaseUrl: SUPABASE_URL, fetchJwks: async () => [publicJwk] }),
    })
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept('D001', 'Public Works'), makeDept('D002', 'Water Supply')],
    })
    const grievances = createGrievanceService({
      store: createInMemoryGrievanceStore(),
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
    })
    const runs = createInMemoryRunStore()
    const intake = createIntakeService({
      store: createInMemoryConversationStore(),
      policies,
      grievances,
      extractor: createFallbackIntakeExtractor(),
      runs,
    })

    const silentCandidates: SilentCandidate[] = [
      {
        grievanceId: '10000000-0000-4000-8000-000000000001',
        reference: 'NV-500001',
        citizenId: CITIZEN_A,
        departmentId: 'D001',
        status: 'RESOLVED',
        priority: 'HIGH',
        resolutionVersion: 1,
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
      {
        grievanceId: '10000000-0000-4000-8000-000000000002',
        reference: 'NV-500002',
        citizenId: CITIZEN_B,
        departmentId: 'D002',
        status: 'RESOLVED',
        priority: 'LOW',
        resolutionVersion: 1,
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
    ]
    const silentCitizens = createSilentCitizenService({
      store: createInMemorySilentCitizenStore({ listCandidates: () => silentCandidates }),
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    })

    const analytics = createAnalyticsService({
      store: createInMemoryAnalyticsStore({
        listGrievances: () => [
          { status: 'ASSIGNED', departmentId: 'D001', submittedAt: '2026-12-28T10:00:00.000Z' },
          { status: 'RESOLVED', departmentId: 'D001', submittedAt: '2026-12-28T11:00:00.000Z' },
          { status: 'CLOSED', departmentId: 'D002', submittedAt: '2026-12-28T12:00:00.000Z' },
        ],
        countOpenReviews: dept => (dept === 'D001' ? 1 : 2),
        countActiveAlerts: dept => (dept === 'D001' ? 1 : 3),
        countIncidents: dept => (dept === 'D001' ? 1 : 2),
      }),
    })

    const app = createApp({
      auth,
      domain: {
        policies,
        grievances,
        intake,
        runs,
        silentCitizens,
        analytics,
      },
    })

    await withServer(app, async baseUrl => {
      const tokenA = makeToken(CITIZEN_A)
      const tokenB = makeToken(CITIZEN_B)
      const officer1Token = makeToken(OFFICER_D1)
      const adminToken = makeToken(ADMIN_ID)

      // 1. Start conversation, edit draft, and list open drafts for Citizen A
      const startRes = await fetch(`${baseUrl}${routes.conversations.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ language: 'en', idempotencyKey: randomUUID() }),
      })
      expect(startRes.status).toBe(200)
      const { data: { conversationId } } = routes.conversations.response.parse(await startRes.json())

      const editRes = await fetch(`${baseUrl}${routes.editDraft.path.replace(':id', conversationId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          draft: {
            description: 'Deep pothole near Station Road bus stand.',
            categoryId: 'C001',
            location: 'Station Road, Nanded',
            urgency: 'HIGH',
          },
          expectedVersion: 1,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(editRes.status).toBe(200)

      const listARes = await fetch(`${baseUrl}${routes.listConversations.path}`, {
        headers: { authorization: `Bearer ${tokenA}` },
      })
      expect(listARes.status).toBe(200)
      const listA = routes.listConversations.response.parse(await listARes.json())
      expect(listA.data).toHaveLength(1)
      expect(listA.data[0]!.conversationId).toBe(conversationId)

      const listBRes = await fetch(`${baseUrl}${routes.listConversations.path}`, {
        headers: { authorization: `Bearer ${tokenB}` },
      })
      expect(listBRes.status).toBe(200)
      const listB = routes.listConversations.response.parse(await listBRes.json())
      expect(listB.data).toHaveLength(0)

      // 2. Confirm with idempotencyKey twice -> single grievance & reference; GET /conversations/:id reconciles
      const confirmKey = randomUUID()
      const confirm1 = await fetch(`${baseUrl}${routes.confirm.path.replace(':id', conversationId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ draftVersion: 2, idempotencyKey: confirmKey }),
      })
      expect(confirm1.status).toBe(202)
      const sub1 = routes.confirm.response.parse(await confirm1.json()).data

      const confirm2 = await fetch(`${baseUrl}${routes.confirm.path.replace(':id', conversationId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ draftVersion: 2, idempotencyKey: confirmKey }),
      })
      expect(confirm2.status).toBe(202)
      const sub2 = routes.confirm.response.parse(await confirm2.json()).data
      expect(sub2.grievanceId).toBe(sub1.grievanceId)
      expect(sub2.reference).toBe(sub1.reference)

      const stateRes = await fetch(`${baseUrl}${routes.conversation.path.replace(':id', conversationId)}`, {
        headers: { authorization: `Bearer ${tokenA}` },
      })
      expect(stateRes.status).toBe(200)
      const state = routes.conversation.response.parse(await stateRes.json()).data
      expect(state.status).toBe('CONFIRMED')
      expect(state.submission?.reference).toBe(sub1.reference)

      // 3. Silent citizen scan & idempotency
      const scan1 = await fetch(`${baseUrl}${routes.scanSilentCitizens.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ reminderAfterHours: 48, urgentAfterHours: 72 }),
      })
      expect(scan1.status).toBe(200)
      const scan1Data = routes.scanSilentCitizens.response.parse(await scan1.json()).data
      expect(scan1Data.remindersCreated).toBe(2)
      expect(scan1Data.urgentFlagsCreated).toBe(2)
      expect(scan1Data.silenceNeverImpliesAgreement).toBe(true)

      const scan2 = await fetch(`${baseUrl}${routes.scanSilentCitizens.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ reminderAfterHours: 48, urgentAfterHours: 72 }),
      })
      expect(scan2.status).toBe(200)
      const scan2Data = routes.scanSilentCitizens.response.parse(await scan2.json()).data
      expect(scan2Data.remindersCreated).toBe(0)

      const remARes = await fetch(`${baseUrl}${routes.silentReminders.path}`, {
        headers: { authorization: `Bearer ${tokenA}` },
      })
      expect(remARes.status).toBe(200)
      const remA = routes.silentReminders.response.parse(await remARes.json()).data
      expect(remA).toHaveLength(1)
      expect(remA[0]!.reference).toBe('NV-500001')
      expect(remA[0]!.urgentHumanFlag).toBe(true)

      // 4. Server-side analytics RBAC & totals
      const citizenAnalytics = await fetch(
        `${baseUrl}${routes.analytics.path}?scope=LIVE&from=2026-12-01T00:00:00.000Z&to=2026-12-30T00:00:00.000Z`,
        { headers: { authorization: `Bearer ${tokenA}` } },
      )
      expect(citizenAnalytics.status).toBe(403)

      const officerCrossDept = await fetch(
        `${baseUrl}${routes.analytics.path}?scope=LIVE&from=2026-12-01T00:00:00.000Z&to=2026-12-30T00:00:00.000Z&departmentId=D002`,
        { headers: { authorization: `Bearer ${officer1Token}` } },
      )
      expect(officerCrossDept.status).toBe(403)

      const adminAnalytics = await fetch(
        `${baseUrl}${routes.analytics.path}?scope=LIVE&from=2026-12-01T00:00:00.000Z&to=2026-12-30T00:00:00.000Z`,
        { headers: { authorization: `Bearer ${adminToken}` } },
      )
      expect(adminAnalytics.status).toBe(200)
      const ov = routes.analytics.response.parse(await adminAnalytics.json()).data
      expect(ov.total).toBe(3)
      expect(ov.pendingReviews).toBe(2)
      expect(ov.activeAlerts).toBe(3)
      expect(ov.incidents).toBe(2)
    })
  })
})
