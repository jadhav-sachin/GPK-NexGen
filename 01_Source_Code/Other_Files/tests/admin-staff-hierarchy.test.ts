import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../../Backend/src/app.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  type SupabaseAuthGateway,
  type TrustedProfile,
} from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createEscalationsService,
  createInMemoryExtensionStore,
  createSimulatedClock,
} from '../../Backend/src/modules/extensions/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import { createInMemoryPolicyRepository } from '../../Backend/src/modules/policy/index.js'

const servers: Server[] = []

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      s => new Promise<void>(resolve => s.close(() => resolve())),
    ),
  )
})

function startServer(app: ReturnType<typeof createApp>): Promise<string> {
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => {
      servers.push(srv)
      const addr = srv.address() as AddressInfo
      resolve(`http://127.0.0.1:${addr.port}`)
    })
  })
}

const CITIZEN_ID = '00000000-0000-4000-8000-000000000101'
const DUTY_ID = '00000000-0000-4000-8000-000000000201'
const SUP_ID = '00000000-0000-4000-8000-000000000202'
const SENIOR_ID = '00000000-0000-4000-8000-000000000203'
const ADMIN_ID = '00000000-0000-4000-8000-000000000301'
const NEW_EMP_ID = '00000000-0000-4000-8000-000000000401'

function createFakeAuth(profiles: ReturnType<typeof createInMemoryProfileRepository>) {
  const tokens: Record<string, string> = {
    'tok-citizen': CITIZEN_ID,
    'tok-duty': DUTY_ID,
    'tok-sup': SUP_ID,
    'tok-admin': ADMIN_ID,
  }
  const gateway: SupabaseAuthGateway = {
    async signUp() {
      return { userId: null, accessToken: null, refreshToken: null, confirmationRequired: true }
    },
    async signInWithPassword() {
      return { userId: CITIZEN_ID, accessToken: 'tok-citizen', refreshToken: 'r' }
    },
    async signOutLocal() {},
    async completeRecovery() {},
    async resetPasswordForEmail() {},
  }
  return createAuthService({
    supabaseUrl: 'https://example.supabase.co',
    webOrigin: 'http://127.0.0.1:5173',
    profiles,
    allowedRecoveryEmails: new Set(),
    gateway,
    jwtVerifier: {
      issuer: 'https://example.supabase.co/auth/v1',
      async verify(token: string) {
        const sub = tokens[token]
        if (!sub) return null
        return {
          userId: sub,
          issuer: 'https://example.supabase.co/auth/v1',
          expiresAt: '2027-01-01T00:00:00.000Z',
          expiresAtMs: Date.now() + 3_600_000,
          keyId: 'k1',
        }
      },
    },
  })
}

describe('Admin employee management, department directory & actual escalation ownership', () => {
  it('enforces admin RBAC, provisions/updates/deactivates staff, prevents citizen overwrite, and lists departments with zero workload', async () => {
    const initialProfiles: TrustedProfile[] = [
      { userId: CITIZEN_ID, role: 'citizen', departmentId: null, canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
      { userId: DUTY_ID, role: 'officer', departmentId: 'D001', operationalLevel: 'DUTY_OFFICER', displayName: 'Duty One', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
      { userId: ADMIN_ID, role: 'admin', departmentId: null, operationalLevel: 'SENIOR_OFFICER', displayName: 'District Admin', canReviewUnassigned: true, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
    ]
    const profiles = createInMemoryProfileRepository(initialProfiles)
    const auth = createFakeAuth(profiles)
    const policies = createInMemoryPolicyRepository({
      departments: [
        {
          departmentId: 'D001',
          departmentName: 'Water Supply',
          serviceScope: 'Water',
          jurisdictionType: 'taluka',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'wh-d001',
          isRealContact: false,
        },
        {
          departmentId: 'D009',
          departmentName: 'Zero Workload Cell',
          serviceScope: 'Special',
          jurisdictionType: 'taluka',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'wh-d009',
          isRealContact: false,
        },
      ],
      categories: [],
    })
    const grievances = createGrievanceService({
      store: createInMemoryGrievanceStore(),
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
    })

    const baseUrl = await startServer(
      createApp({
        auth,
        profiles,
        domain: { policies, grievances },
      }),
    )

    // Citizen and Officer are denied admin endpoints
    const citRes = await fetch(`${baseUrl}/api/v1/admin/employees`, {
      headers: { Authorization: 'Bearer tok-citizen' },
    })
    expect(citRes.status).toBe(403)

    const offRes = await fetch(`${baseUrl}/api/v1/admin/employees`, {
      headers: { Authorization: 'Bearer tok-duty' },
    })
    expect(offRes.status).toBe(403)

    // Admin cannot overwrite existing citizen profile
    const overwriteRes = await fetch(`${baseUrl}/api/v1/admin/employees`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: CITIZEN_ID,
        role: 'officer',
        departmentId: 'D001',
        operationalLevel: 'SUPERVISOR',
      }),
    })
    expect(overwriteRes.status).toBe(409)

    // Admin provisions a supervisor in D001
    const createRes = await fetch(`${baseUrl}/api/v1/admin/employees`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: NEW_EMP_ID,
        displayName: 'Supervisor Two',
        role: 'officer',
        departmentId: 'D001',
        operationalLevel: 'SUPERVISOR',
      }),
    })
    expect(createRes.status).toBe(201)
    const createdJson = (await createRes.json()) as { data: { operationalLevel: string; active: boolean } }
    expect(createdJson.data.operationalLevel).toBe('SUPERVISOR')
    expect(createdJson.data.active).toBe(true)

    // Department directory includes D009 with zero workload and D001 with mapped Duty Officer & Supervisor
    const deptRes = await fetch(`${baseUrl}/api/v1/admin/departments`, {
      headers: { Authorization: 'Bearer tok-admin' },
    })
    expect(deptRes.status).toBe(200)
    const deptJson = (await deptRes.json()) as {
      data: Array<{
        departmentId: string
        assignedEmployees: number
        dutyOfficer: { userId: string } | null
        supervisor: { userId: string } | null
      }>
    }
    const d001 = deptJson.data.find(d => d.departmentId === 'D001')
    const d009 = deptJson.data.find(d => d.departmentId === 'D009')
    expect(d001?.assignedEmployees).toBe(2)
    expect(d001?.dutyOfficer?.userId).toBe(DUTY_ID)
    expect(d001?.supervisor?.userId).toBe(NEW_EMP_ID)
    expect(d009?.assignedEmployees).toBe(0)

    // Admin deactivates employee and cannot deactivate self
    const deactRes = await fetch(`${baseUrl}/api/v1/admin/employees/${NEW_EMP_ID}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    })
    expect(deactRes.status).toBe(200)
    expect(((await deactRes.json()) as { data: { active: boolean } }).data.active).toBe(false)

    const selfDeactRes = await fetch(`${baseUrl}/api/v1/admin/employees/${ADMIN_ID}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    })
    expect(selfDeactRes.status).toBe(409)
  })

  it('resolves actual supervisor and senior officer ownership on escalation and flags missing mappings', async () => {
    const profiles = createInMemoryProfileRepository([
      { userId: SUP_ID, role: 'officer', departmentId: 'D001', operationalLevel: 'SUPERVISOR', displayName: 'Sup D001', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
      { userId: SENIOR_ID, role: 'officer', departmentId: 'D001', operationalLevel: 'SENIOR_OFFICER', displayName: 'Senior D001', canReviewUnassigned: false, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
      { userId: ADMIN_ID, role: 'admin', departmentId: null, operationalLevel: 'SENIOR_OFFICER', displayName: 'Admin', canReviewUnassigned: true, canAccessProtectedIdentity: false, active: true, preferredLanguage: 'en' },
    ])

    const policies = createInMemoryPolicyRepository({
      departments: [
        {
          departmentId: 'D001',
          departmentName: 'Water Supply',
          serviceScope: 'Water',
          jurisdictionType: 'taluka',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'wh-d001',
          isRealContact: false,
        },
        {
          departmentId: 'D002',
          departmentName: 'Unstaffed Dept',
          serviceScope: 'Other',
          jurisdictionType: 'taluka',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'wh-d002',
          isRealContact: false,
        },
      ],
      categories: [],
    })
    const grievanceStore = createInMemoryGrievanceStore()
    const grievanceId = randomUUID()
    const missingDeptGrievanceId = randomUUID()
    const nowIso = '2026-12-29T10:00:00.000Z'
    const pastDue = '2026-12-30T08:00:00.000Z'

    await grievanceStore.withTransaction(async tx => {
      await tx.insertGrievance({
        grievanceId,
        reference: 'NV-ESC-01',
        citizenId: CITIZEN_ID,
        categoryId: 'C001',
        departmentId: 'D001',
        assignee: 'Water Desk',
        status: 'SUBMITTED',
        priority: 'HIGH',
        summary: 'Main leak',
        description: 'Main leak near square',
        broadLocation: 'Nanded',
        sensitive: false,
        identityHiding: false,
        policyVersion: 'V1',
        policySnapshot: null,
        submittedAt: nowIso,
        dueAt: pastDue,
      })
      await tx.updateGrievanceVersioned(grievanceId, 1, { status: 'ASSIGNED', updatedAt: nowIso })
      await tx.insertGrievance({
        grievanceId: missingDeptGrievanceId,
        reference: 'NV-ESC-02',
        citizenId: CITIZEN_ID,
        categoryId: 'C001',
        departmentId: 'D002',
        assignee: 'Unstaffed Desk',
        status: 'SUBMITTED',
        priority: 'HIGH',
        summary: 'Unstaffed dept issue',
        description: 'Issue in unstaffed dept',
        broadLocation: 'Nanded',
        sensitive: false,
        identityHiding: false,
        policyVersion: 'V1',
        policySnapshot: null,
        submittedAt: nowIso,
        dueAt: pastDue,
      })
      await tx.updateGrievanceVersioned(missingDeptGrievanceId, 1, { status: 'ASSIGNED', updatedAt: nowIso })
    })

    let fakeNow = new Date('2026-12-30T09:00:00.000Z')
    const clock = createSimulatedClock(() => fakeNow)
    const extStore = createInMemoryExtensionStore(grievanceStore)
    const escalations = createEscalationsService({
      store: extStore,
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
      now: () => clock.now(),
      resolveDepartmentOfficer: (deptId, lvl) => profiles.findActiveDepartmentOfficer!(deptId, lvl),
    })

    const adminCaller = makeHumanCaller(
      {
        profile: (await profiles.findByUserId(ADMIN_ID))!,
        expiresAt: '2026-12-31T00:00:00.000Z',
      },
      randomUUID(),
    )

    // 1. Escalate D001 -> assigns real SUP_ID
    const supState = await escalations.checkEscalation(adminCaller, grievanceId, {
      idempotencyKey: randomUUID(),
    })
    expect(supState.currentLevel).toBe('SUPERVISOR')
    expect(supState.currentOwnerUserId).toBe(SUP_ID)
    expect(supState.requiresHumanIntervention).toBe(false)

    // Duplicate check in same window does not re-escalate
    const dupState = await escalations.checkEscalation(adminCaller, grievanceId, {
      idempotencyKey: randomUUID(),
    })
    expect(dupState.currentLevel).toBe('SUPERVISOR')
    expect(dupState.escalationHistory).toHaveLength(1)

    // 2. Advance clock past supervisor deadline -> assigns real SENIOR_ID
    fakeNow = new Date('2026-12-31T10:00:00.000Z')
    const seniorState = await escalations.checkEscalation(adminCaller, grievanceId, {
      idempotencyKey: randomUUID(),
    })
    expect(seniorState.currentLevel).toBe('SENIOR_OFFICER')
    expect(seniorState.currentOwnerUserId).toBe(SENIOR_ID)
    expect(seniorState.escalationHistory).toHaveLength(2)

    // 3. Missing officer mapping in D002 routes to human intervention without losing grievance
    const missingState = await escalations.checkEscalation(adminCaller, missingDeptGrievanceId, {
      idempotencyKey: randomUUID(),
    })
    expect(missingState.currentLevel).toBe('SUPERVISOR')
    expect(missingState.currentOwnerUserId).toBeNull()
    expect(missingState.requiresHumanIntervention).toBe(true)
    expect(missingState.humanInterventionReason).toContain('D002')
  })
})
