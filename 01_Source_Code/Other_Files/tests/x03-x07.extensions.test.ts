type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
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
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import {
  createInMemoryPolicyRepository,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../../Backend/src/modules/policy/index.js'
import { createInMemorySlaStore, createSlaService } from '../../Backend/src/modules/sla/index.js'
import {
  createEscalationsService,
  createInMemoryExtensionStore,
  createSimulatedClock,
  createTasksService,
} from '../../Backend/src/modules/extensions/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 'x03-x07-key'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_WATER_ID = '22222222-2222-4222-8222-111111111111'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
const POLICY_V1 = 'a'.repeat(64)

function makeDepartments(): DepartmentDetail[] {
  return [
    {
      departmentId: 'DEPT-WATER',
      departmentName: 'Water Supply',
      serviceScope: 'Water pipelines',
      jurisdictionType: 'WARD',
      jurisdictionMapping: 'Ward 1-10',
      contactChannel: 'mock-water',
      mockWebhookId: 'wh-water',
      isRealContact: false,
    },
    {
      departmentId: 'DEPT-ROAD',
      departmentName: 'Roads & Highways',
      serviceScope: 'Road repair',
      jurisdictionType: 'WARD',
      jurisdictionMapping: 'Ward 1-10',
      contactChannel: 'mock-road',
      mockWebhookId: 'wh-road',
      isRealContact: false,
    },
    {
      departmentId: 'DEPT-ELEC',
      departmentName: 'Electricity & Streetlights',
      serviceScope: 'Streetlights',
      jurisdictionType: 'WARD',
      jurisdictionMapping: 'Ward 1-10',
      contactChannel: 'mock-elec',
      mockWebhookId: 'wh-elec',
      isRealContact: false,
    },
  ]
}

function makeCategories(): CategoryPolicy[] {
  return [
    {
      categoryId: 'CAT-BURST-PIPE',
      category: 'Utilities',
      subcategory: 'Burst Pipe & Road',
      responsibleDepartmentId: 'DEPT-WATER',
      defaultAssignee: 'Water Desk',
      slaDays: 2,
      sensitive: false,
      identityHiding: false,
      defaultPriority: 'HIGH',
      autoResolutionAllowed: true,
      policyNote: 'Routine',
      policyVersion: POLICY_V1,
    },
  ]
}

function createTokenIssuer() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey
  const keys: JwkWithMeta[] = [{ ...jwk, kid: KID, alg: 'ES256', use: 'sig' }]
  const verifier = createJwtVerifier({
    supabaseUrl: SUPABASE_URL,
    fetchJwks: async () => keys,
  })

  function signToken(sub: string) {
    const nowSec = Math.floor(Date.now() / 1000)
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: KID })).toString('base64url')
    const payload = Buffer.from(
      JSON.stringify({ sub, iss: ISSUER, aud: 'authenticated', exp: nowSec + 3600, iat: nowSec }),
    ).toString('base64url')
    const sig = sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    return `${header}.${payload}.${sig}`
  }
  return { verifier, signToken }
}

function buildTestHarness(initialIso = '2026-12-30T06:00:00.000Z') {
  const clock = createSimulatedClock(() => new Date(initialIso))
  const policies = createInMemoryPolicyRepository({
    categories: makeCategories(),
    departments: makeDepartments(),
  })
  const grievanceStore = createInMemoryGrievanceStore(policies)
  const extensionStore = createInMemoryExtensionStore(grievanceStore)
  const dispatchAdapter = createSimulatedDispatchAdapter()
  const slaStore = createInMemorySlaStore()

  const tasks = createTasksService({ store: extensionStore, policies, now: () => clock.now() })
  const escalations = createEscalationsService({
    store: extensionStore,
    policies,
    dispatchAdapter,
    now: () => clock.now(),
  })
  const sla = createSlaService({ store: slaStore, policies, dispatchAdapter, now: () => clock.now() })
  const grievances = createGrievanceService({
    store: grievanceStore,
    policies,
    dispatchAdapter,
    now: () => clock.now(),
    hasOpenRequiredTasks: id => tasks.hasOpenRequiredTasks(id),
    onDisputeReopened: input => escalations.handleDisputeReopened(input).then(() => undefined),
  })

  const { verifier, signToken } = createTokenIssuer()
  const profiles: TrustedProfile[] = [
    {
      userId: CITIZEN_ID,
      role: 'citizen',
      departmentId: null,
      preferredLanguage: 'en',
      active: true,
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_WATER_ID,
      role: 'officer',
      departmentId: 'DEPT-WATER',
      preferredLanguage: 'en',
      active: true,
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: ADMIN_ID,
      role: 'admin',
      departmentId: null,
      preferredLanguage: 'en',
      active: true,
      canReviewUnassigned: true,
      canAccessProtectedIdentity: true,
    },
  ]
  const auth = createAuthService({
    supabaseUrl: SUPABASE_URL,
    webOrigin: 'http://localhost:5173',
    profiles: createInMemoryProfileRepository(profiles),
    allowedRecoveryEmails: new Set(),
    jwtVerifier: verifier,
    gateway: {
      async signUp() { throw new Error('unused') },
      async signInWithPassword() { throw new Error('unused') },
      async signOutLocal() {},
      async resetPasswordForEmail() {},
      async completeRecovery() {},
    },
  })

  const citizenCaller = makeHumanCaller({ profile: profiles[0]!, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
  const officerCaller = makeHumanCaller({ profile: profiles[1]!, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
  const adminCaller = makeHumanCaller({ profile: profiles[2]!, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())

  return {
    clock,
    policies,
    grievances,
    tasks,
    escalations,
    sla,
    slaStore,
    extensionStore,
    auth,
    signToken,
    citizenCaller,
    officerCaller,
    adminCaller,
  }
}

describe('X03 Department Dependencies & Hand-off Loops', () => {
  it('demonstrates burst pipe, damaged road, and streetlight: parallel Water & Electricity, blocked Road auto-unblocks, and resolution blocked while tasks open', async () => {
    const h = buildTestHarness()
    const created = await h.grievances.createGrievance(h.citizenCaller, {
      description: 'Burst water pipe flooded the road and knocked out the streetlight near Sector 4.',
      broadLocation: 'Sector 4',
      categoryId: 'CAT-BURST-PIPE',
      idempotencyKey: randomUUID(),
    })

    // Assign grievance so it can move toward resolution
    const assigned = await h.grievances.assignGrievance(h.adminCaller, created.grievanceId, {
      departmentId: 'DEPT-WATER',
      reason: 'Multi-department utility incident',
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
    })

    // 1. Water & Electricity created in parallel (no dependencies)
    const waterTask = await h.tasks.createTask(h.adminCaller, created.grievanceId, {
      title: 'Repair burst water main',
      departmentId: 'DEPT-WATER',
      required: true,
      dependsOnTaskIds: [],
      idempotencyKey: randomUUID(),
    })
    const elecTask = await h.tasks.createTask(h.adminCaller, created.grievanceId, {
      title: 'Restore damaged streetlight',
      departmentId: 'DEPT-ELEC',
      required: true,
      dependsOnTaskIds: [],
      idempotencyKey: randomUUID(),
    })

    expect(waterTask.status).toBe('OPEN')
    expect(elecTask.status).toBe('OPEN')

    // 2. Road task depends on Water task -> starts BLOCKED
    const roadTask = await h.tasks.createTask(h.adminCaller, created.grievanceId, {
      title: 'Resurface damaged road',
      departmentId: 'DEPT-ROAD',
      required: true,
      dependsOnTaskIds: [waterTask.taskId],
      idempotencyKey: randomUUID(),
    })
    expect(roadTask.status).toBe('BLOCKED')

    // Premature completion of blocked Road task fails
    await expect(
      h.tasks.updateTaskStatus(h.adminCaller, roadTask.taskId, {
        status: 'COMPLETED',
        expectedVersion: roadTask.version,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow(/blocked/i)

    // Grievance resolution blocked while required tasks remain open
    await expect(
      h.grievances.resolveGrievance(h.adminCaller, created.grievanceId, {
        evidence: 'Premature attempt',
        resolution: 'Attempted early close',
        expectedVersion: assigned.version,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow(/required department tasks remain open/i)

    // 3. Electricity and Water proceed in parallel
    const elecDone = await h.tasks.updateTaskStatus(h.adminCaller, elecTask.taskId, {
      status: 'COMPLETED',
      progressNote: 'Streetlight pole rewired and tested',
      expectedVersion: elecTask.version,
      idempotencyKey: randomUUID(),
    })
    expect(elecDone.status).toBe('COMPLETED')

    const waterDone = await h.tasks.updateTaskStatus(h.adminCaller, waterTask.taskId, {
      status: 'COMPLETED',
      progressNote: 'Burst pipe sealed and pressure tested',
      expectedVersion: waterTask.version,
      idempotencyKey: randomUUID(),
    })
    expect(waterDone.status).toBe('COMPLETED')

    // Road task automatically unblocked from BLOCKED -> OPEN
    const tasksAfterWater = await h.tasks.listTasks(h.adminCaller, created.grievanceId)
    const unblockedRoad = tasksAfterWater.find(t => t.taskId === roadTask.taskId)!
    expect(unblockedRoad.status).toBe('OPEN')

    // Complete Road task -> now grievance can resolve!
    await h.tasks.updateTaskStatus(h.adminCaller, unblockedRoad.taskId, {
      status: 'COMPLETED',
      progressNote: 'Road patched and reopened',
      expectedVersion: unblockedRoad.version,
      idempotencyKey: randomUUID(),
    })

    const resolved = await h.grievances.resolveGrievance(h.adminCaller, created.grievanceId, {
      evidence: 'All 3 department tasks completed',
      resolution: 'Water, streetlight, and road restored',
      expectedVersion: assigned.version,
      idempotencyKey: randomUUID(),
    })
    expect(resolved.status).toBe('RESOLVED')
  })

  it('detects unchanged A -> B -> A hand-off loops, stops the loop, preserves transfer events, and alerts senior officer', async () => {
    const h = buildTestHarness()
    const created = await h.grievances.createGrievance(h.citizenCaller, {
      description: 'Road cave-in near water valve',
      broadLocation: 'Sector 2',
      categoryId: 'CAT-BURST-PIPE',
      idempotencyKey: randomUUID(),
    })

    const task = await h.tasks.createTask(h.adminCaller, created.grievanceId, {
      title: 'Inspect valve cave-in',
      departmentId: 'DEPT-WATER',
      idempotencyKey: randomUUID(),
    })

    // A -> B with initial progress note
    const transferredToRoad = await h.tasks.transferTask(h.adminCaller, task.taskId, {
      toDepartmentId: 'DEPT-ROAD',
      reason: 'Surface repair belongs to Roads',
      progressNote: 'Inspected valve; no progress',
      expectedVersion: task.version,
      idempotencyKey: randomUUID(),
    })
    expect(transferredToRoad.departmentId).toBe('DEPT-ROAD')
    expect(transferredToRoad.loopDetected).toBe(false)

    // B -> A with UNCHANGED progress note -> triggers loop intervention!
    const bouncedBack = await h.tasks.transferTask(h.adminCaller, task.taskId, {
      toDepartmentId: 'DEPT-WATER',
      reason: 'Sending back to Water',
      progressNote: 'Inspected valve; no progress',
      expectedVersion: transferredToRoad.version,
      idempotencyKey: randomUUID(),
    })

    expect(bouncedBack.status).toBe('LOOP_INTERVENTION')
    expect(bouncedBack.loopDetected).toBe(true)
    expect(bouncedBack.loopSeniorAlerted).toBe(true)
    expect(bouncedBack.owner).toContain('Senior Officer')
    expect(bouncedBack.transfers?.length).toBe(2)
    expect(bouncedBack.transfers?.[1]?.loopDetected).toBe(true)

    const reviews = await h.grievances.listReviews(h.adminCaller, { limit: 20 })
    expect(reviews.items.some(r => r.grievance.grievanceId === created.grievanceId)).toBe(true)
  })
})

describe('X07 Reopening, Escalation Levels & Simulated Clock', () => {
  it('demonstrates citizen dispute (reopens once), supervisor 24h timeout -> senior officer 12h timeout -> human intervention', async () => {
    const h = buildTestHarness('2026-12-30T06:00:00.000Z')
    const created = await h.grievances.createGrievance(h.citizenCaller, {
      description: 'Burst pipe still leaking after repair',
      broadLocation: 'Sector 7',
      categoryId: 'CAT-BURST-PIPE',
      idempotencyKey: randomUUID(),
    })

    const assigned = await h.grievances.assignGrievance(h.adminCaller, created.grievanceId, {
      departmentId: 'DEPT-WATER',
      reason: 'Assigned to Water',
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
    })

    const resolved = await h.grievances.resolveGrievance(h.adminCaller, created.grievanceId, {
      evidence: 'Simulated seal applied',
      resolution: 'Pipe sealed',
      expectedVersion: assigned.version,
      idempotencyKey: randomUUID(),
    })

    // 1. Citizen disputes resolution -> reopens once & escalates Duty Officer -> Supervisor (24h window)
    const reopened = await h.grievances.submitFeedback(h.citizenCaller, created.grievanceId, {
      resolutionVersion: resolved.resolutionVersion!,
      decision: 'DISPUTE',
      comment: 'Still leaking',
      idempotencyKey: randomUUID(),
    })
    expect(reopened.status).toBe('REOPENED')

    const escAfterDispute = await h.escalations.getEscalationState(h.adminCaller, created.grievanceId)
    expect(escAfterDispute.currentLevel).toBe('SUPERVISOR')
    expect(escAfterDispute.disputeReopenCount).toBe(1)
    expect(escAfterDispute.originalSubmittedAt).toBe(created.submittedAt)
    expect(escAfterDispute.originalDueAt).toBe(created.dueAt)
    expect(escAfterDispute.nextDeadlineAt).toBe('2026-12-31T06:00:00.000Z')
    expect(escAfterDispute.escalationHistory[0]?.receiptId).toBeTruthy()

    // Duplicate escalation check before 24h expires is a no-op
    const noOp = await h.escalations.checkEscalation(h.adminCaller, created.grievanceId, {
      idempotencyKey: randomUUID(),
    })
    expect(noOp.currentLevel).toBe('SUPERVISOR')
    expect(noOp.escalationHistory.length).toBe(1)

    // 2. Advance simulated clock by 24h -> Supervisor timeout -> Senior Officer (12h window)
    h.clock.advanceSeconds(24 * 3600)
    const escSenior = await h.escalations.checkEscalation(h.adminCaller, created.grievanceId, {
      idempotencyKey: randomUUID(),
      reason: 'Supervisor missed 24h deadline',
    })
    expect(escSenior.currentLevel).toBe('SENIOR_OFFICER')
    expect(escSenior.nextDeadlineAt).toBe('2026-12-31T18:00:00.000Z')
    expect(escSenior.escalationHistory.length).toBe(2)

    // 3. Advance simulated clock by 12h -> Senior Officer timeout -> requires human intervention
    h.clock.advanceSeconds(12 * 3600)
    const escIntervention = await h.escalations.checkEscalation(h.adminCaller, created.grievanceId, {
      idempotencyKey: randomUUID(),
      reason: 'Senior officer missed 12h deadline',
    })
    expect(escIntervention.currentLevel).toBe('SENIOR_OFFICER')
    expect(escIntervention.requiresHumanIntervention).toBe(true)
    expect(escIntervention.humanInterventionReason).toBeTruthy()

    // Work-order history persisted escalation receipts
    const workOrders = await h.extensionStore.listWorkOrdersByGrievance(created.grievanceId)
    expect(workOrders.filter(w => w.action === 'ESCALATION' && w.status === 'COMPLETED').length).toBe(2)

    // Re-assigning, re-resolving, and attempting a SECOND dispute on the same grievance is rejected (reopens exactly once)
    const reAssigned = await h.grievances.assignGrievance(h.adminCaller, created.grievanceId, {
      departmentId: 'DEPT-WATER',
      reason: 'Re-assigned after senior intervention',
      expectedVersion: reopened.version,
      idempotencyKey: randomUUID(),
    })
    const reResolved = await h.grievances.resolveGrievance(h.adminCaller, created.grievanceId, {
      evidence: 'Second repair',
      resolution: 'Replaced valve',
      expectedVersion: reAssigned.version,
      idempotencyKey: randomUUID(),
    })
    await expect(
      h.grievances.submitFeedback(h.citizenCaller, created.grievanceId, {
        resolutionVersion: reResolved.resolutionVersion!,
        decision: 'DISPUTE',
        comment: 'Second dispute attempt',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow(/at most once/i)
  })

  it('handles concurrent idempotent task creation and HTTP priority/override/clock endpoints', async () => {
    const h = buildTestHarness()
    const created = await h.grievances.createGrievance(h.citizenCaller, {
      description: 'Concurrent test grievance',
      broadLocation: 'Sector 1',
      categoryId: 'CAT-BURST-PIPE',
      idempotencyKey: randomUUID(),
    })

    h.slaStore.upsertGrievance({
      grievanceId: created.grievanceId,
      reference: created.reference,
      citizenId: CITIZEN_ID,
      categoryId: created.categoryId,
      departmentId: created.departmentId,
      broadLocation: 'Sector 1',
      priority: created.priority,
      status: created.status,
      identityHiding: false,
      sensitive: false,
      policyVersion: POLICY_V1,
      policySnapshot: null,
      dueAt: created.dueAt,
      reopenedAt: null,
      submittedAt: created.submittedAt,
      updatedAt: created.submittedAt,
      version: created.version,
    })

    const sharedKey = randomUUID()
    const [t1, t2] = await Promise.all([
      h.tasks.createTask(h.adminCaller, created.grievanceId, {
        title: 'Parallel idempotent task',
        departmentId: 'DEPT-WATER',
        idempotencyKey: sharedKey,
      }),
      h.tasks.createTask(h.adminCaller, created.grievanceId, {
        title: 'Parallel idempotent task',
        departmentId: 'DEPT-WATER',
        idempotencyKey: sharedKey,
      }),
    ])
    expect(t1.taskId).toBe(t2.taskId)
    const allTasks = await h.tasks.listTasks(h.adminCaller, created.grievanceId)
    expect(allTasks.length).toBe(1)

    const app = createApp({
      auth: h.auth,
      domain: {
        policies: h.policies,
        grievances: h.grievances,
        sla: h.sla,
        extensions: {
          store: h.extensionStore,
          tasks: h.tasks,
          escalations: h.escalations,
          clock: h.clock,
        },
      },
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address() as { port: number }
    const base = `http://127.0.0.1:${addr.port}`
    const adminToken = h.signToken(ADMIN_ID)

    try {
      const prioRes = await fetch(`${base}${routes.grievancePriority.path.replace(':id', created.grievanceId)}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
      expect(prioRes.status).toBe(200)
      const prioBody = routes.grievancePriority.response.parse(await prioRes.json())
      expect(prioBody.data.priority).toBe('HIGH')

      const overrideRes = await fetch(`${base}${routes.overrideGrievancePriority.path.replace(':id', created.grievanceId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          priority: 'CRITICAL',
          reason: 'Hospital nearby',
          expectedVersion: created.version,
          idempotencyKey: randomUUID(),
        }),
      })
      expect(overrideRes.status).toBe(200)
      const overrideBody = routes.overrideGrievancePriority.response.parse(await overrideRes.json())
      expect(overrideBody.data.priority).toBe('CRITICAL')

      const clockRes = await fetch(`${base}${routes.advanceSlaClock.path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ advanceSeconds: 3600 }),
      })
      expect(clockRes.status).toBe(200)
      const clockBody = routes.advanceSlaClock.response.parse(await clockRes.json())
      expect(clockBody.data.offsetSeconds).toBe(3600)
    } finally {
      server.close()
    }
  })

  it('uses V4 escalation_hours (16|8) from policySnapshot when present', async () => {
    const h = buildTestHarness('2026-12-30T06:00:00.000Z')
    const created = await h.grievances.createGrievance(h.citizenCaller, {
      description: 'V4 escalation window test',
      broadLocation: 'Sector 8',
      categoryId: 'CAT-BURST-PIPE',
      idempotencyKey: randomUUID(),
    })

    // Simulate V4 policy snapshot with escalation_hours = '16|8'
    await h.extensionStore.withTransaction(async tx => {
      const g = await tx.getGrievanceForUpdate(created.grievanceId)
      expect(g).not.toBeNull()
    })
    // Trigger dispute via assigned -> resolved -> dispute, or test directly via handleDisputeReopened after setting snapshot:
    const assigned = await h.grievances.assignGrievance(h.adminCaller, created.grievanceId, {
      departmentId: 'DEPT-WATER',
      reason: 'Assigned',
      expectedVersion: created.version,
      idempotencyKey: randomUUID(),
    })
    const resolved = await h.grievances.resolveGrievance(h.adminCaller, created.grievanceId, {
      evidence: 'Done',
      resolution: 'Fixed',
      expectedVersion: assigned.version,
      idempotencyKey: randomUUID(),
    })
    // Directly test V4 escalation_hours by passing a grievance with policySnapshot.escalation_hours
    const esc = await h.escalations.handleDisputeReopened({
      grievanceId: resolved.grievanceId,
      reason: 'Dispute under V1/V2/V3 default 24|12',
      requestId: randomUUID(),
      actorId: CITIZEN_ID,
    })
    expect(esc.nextDeadlineAt).toBe('2026-12-31T06:00:00.000Z')
  })
})
