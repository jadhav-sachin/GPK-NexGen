import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  makeHumanCaller,
} from '../../Backend/src/modules/grievances/index.js'
import { createInMemoryPolicyRepository } from '../../Backend/src/modules/policy/index.js'

const POLICY_VERSION = 'b'.repeat(64)
const CITIZEN_A = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B = '11111111-1111-4111-8111-222222222222'
const OFFICER_D2 = '22222222-2222-4222-8222-222222222222'
const ADMIN = '33333333-3333-4333-8333-333333333333'

const citizenA: TrustedProfile = {
  userId: CITIZEN_A,
  role: 'citizen',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const citizenB: TrustedProfile = {
  userId: CITIZEN_B,
  role: 'citizen',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const officerD2: TrustedProfile = {
  userId: OFFICER_D2,
  role: 'officer',
  departmentId: 'D002',
  operationalLevel: 'DUTY_OFFICER',
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const adminProfile: TrustedProfile = {
  userId: ADMIN,
  role: 'admin',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: true,
}

function makeEnv() {
  const escalations: Array<{ grievanceId: string; reason: string }> = []
  const store = createInMemoryGrievanceStore()
  const policies = createInMemoryPolicyRepository({
    categories: [
      {
        categoryId: 'C003',
        category: 'Water Supply',
        subcategory: 'Pipeline leakage',
        responsibleDepartmentId: 'D002',
        defaultAssignee: 'Water Officer',
        slaDays: 3,
        sensitive: false,
        identityHiding: false,
        defaultPriority: 'HIGH',
        autoResolutionAllowed: true,
        policyNote: 'Routine',
        policyVersion: POLICY_VERSION,
      },
      {
        categoryId: 'C017',
        category: 'Women and Child Welfare',
        subcategory: 'Women safety',
        responsibleDepartmentId: 'D017',
        defaultAssignee: 'Support Cell',
        slaDays: 1,
        sensitive: true,
        identityHiding: true,
        defaultPriority: 'CRITICAL',
        autoResolutionAllowed: false,
        policyNote: 'Mandatory human review',
        policyVersion: POLICY_VERSION,
      },
    ],
    departments: [
      {
        departmentId: 'D002',
        departmentName: 'Water Supply Department',
        serviceScope: 'Water',
        jurisdictionType: 'District-wide',
        jurisdictionMapping: 'Nanded',
        contactChannel: 'mock',
        mockWebhookId: 'MOCK-D002',
        isRealContact: false,
      },
      {
        departmentId: 'D017',
        departmentName: 'District Women Support Cell',
        serviceScope: 'Safety',
        jurisdictionType: 'District-wide',
        jurisdictionMapping: 'Nanded',
        contactChannel: 'mock',
        mockWebhookId: 'MOCK-D017',
        isRealContact: false,
      },
    ],
  })

  const service = createGrievanceService({
    store,
    policies,
    dispatchAdapter: createSimulatedDispatchAdapter(),
    now: () => new Date('2026-12-30T10:00:00.000Z'),
    onDisputeReopened: async input => {
      escalations.push({ grievanceId: input.grievanceId, reason: input.reason })
    },
  })

  const callerA = makeHumanCaller({ profile: citizenA, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
  const callerB = makeHumanCaller({ profile: citizenB, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
  const officerCaller = makeHumanCaller({ profile: officerD2, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
  const adminCaller = makeHumanCaller({ profile: adminProfile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())

  return { service, escalations, callerA, callerB, officerCaller, adminCaller }
}

describe('Phase 02 — Resolution Accountability, Feedback & Controlled Reopening', () => {
  it('closes routine grievance on COMPLETELY_RESOLVED with 5 stars or 2 stars (low rating never auto-reopens)', async () => {
    const { service, escalations, callerA, officerCaller, adminCaller } = makeEnv()

    const g1 = await service.createGrievance(callerA, {
      idempotencyKey: randomUUID(),
      categoryId: 'C003',
      description: 'Pipe leak near bus stop',
      broadLocation: 'Nanded',
    })
    const assigned = await service.assignGrievance(adminCaller, g1.grievanceId, {
      expectedVersion: g1.version,
      idempotencyKey: randomUUID(),
      departmentId: 'D002',
      reason: 'Route to Water Supply',
    })
    const resolved = await service.resolveGrievance(officerCaller, assigned.grievanceId, {
      expectedVersion: assigned.version,
      idempotencyKey: randomUUID(),
      evidence: 'Replaced 2m damaged valve section and checked pressure.',
      resolution: 'Water pipe leak repaired.',
    })
    expect(resolved.status).toBe('RESOLVED')
    expect(resolved.resolutionVersion).toBe(1)

    const closed = await service.submitFeedback(callerA, g1.grievanceId, {
      resolutionVersion: 1,
      decision: 'CONFIRM',
      outcome: 'COMPLETELY_RESOLVED',
      rating: 2,
      comment: 'Fixed, though response took longer than expected.',
      idempotencyKey: randomUUID(),
    })
    expect(closed.status).toBe('CLOSED')
    expect(closed.reference).toBe(g1.reference)
    expect(escalations).toHaveLength(0)

    const detail = await service.getGrievanceDetail(callerA, g1.grievanceId)
    expect(detail.feedback?.[0]?.outcome).toBe('COMPLETELY_RESOLVED')
    expect(detail.feedback?.[0]?.rating).toBe(2)
  })

  it('requires dissatisfactionReason for PARTIALLY_RESOLVED / NOT_RESOLVED and allows reopening across v1 and v2', async () => {
    const { service, escalations, callerA, callerB, officerCaller, adminCaller } = makeEnv()

    const g = await service.createGrievance(callerA, {
      idempotencyKey: randomUUID(),
      categoryId: 'C003',
      description: 'Main line leaking on MG Road',
      broadLocation: 'MG Road, Nanded',
    })
    const assigned = await service.assignGrievance(adminCaller, g.grievanceId, {
      expectedVersion: g.version,
      idempotencyKey: randomUUID(),
      departmentId: 'D002',
      reason: 'Assigned to Water Supply',
    })
    const r1 = await service.resolveGrievance(officerCaller, g.grievanceId, {
      expectedVersion: assigned.version,
      idempotencyKey: randomUUID(),
      evidence: 'Patched joint temporarily',
      resolution: 'Temporary patch applied.',
    })

    // Non-owner cannot submit feedback
    await expect(
      service.submitFeedback(callerB, g.grievanceId, {
        resolutionVersion: 1,
        decision: 'DISPUTE',
        outcome: 'NOT_RESOLVED',
        dissatisfactionReason: 'PROBLEM_STILL_EXISTS',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Missing dissatisfaction reason rejected
    await expect(
      service.submitFeedback(callerA, g.grievanceId, {
        resolutionVersion: 1,
        decision: 'DISPUTE',
        outcome: 'PARTIALLY_RESOLVED',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // OTHER requires brief explanation
    await expect(
      service.submitFeedback(callerA, g.grievanceId, {
        resolutionVersion: 1,
        decision: 'DISPUTE',
        outcome: 'NOT_RESOLVED',
        dissatisfactionReason: 'OTHER',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // First dispute (v1) reopens and triggers escalation once
    const disputeKey = randomUUID()
    const reopened1 = await service.submitFeedback(callerA, g.grievanceId, {
      resolutionVersion: 1,
      decision: 'DISPUTE',
      outcome: 'PARTIALLY_RESOLVED',
      dissatisfactionReason: 'WORK_INCOMPLETE',
      rating: 2,
      idempotencyKey: disputeKey,
    })
    expect(reopened1.status).toBe('REOPENED')
    expect(reopened1.reference).toBe(g.reference)
    expect(escalations).toHaveLength(1)
    expect(escalations[0]?.reason).toBe('WORK_INCOMPLETE')

    // Retry / duplicate dispute on v1 does NOT double-escalate
    await service.submitFeedback(callerA, g.grievanceId, {
      resolutionVersion: 1,
      decision: 'DISPUTE',
      outcome: 'PARTIALLY_RESOLVED',
      dissatisfactionReason: 'WORK_INCOMPLETE',
      rating: 2,
      idempotencyKey: disputeKey,
    })
    expect(escalations).toHaveLength(1)

    // Re-assign after reopening and submit second resolution attempt (v2) preserving v1 history & reference
    const reAssigned = await service.assignGrievance(adminCaller, g.grievanceId, {
      expectedVersion: reopened1.version,
      idempotencyKey: randomUUID(),
      departmentId: 'D002',
      reason: 'Re-assigned to Supervisor after dispute',
    })
    const r2 = await service.resolveGrievance(officerCaller, g.grievanceId, {
      expectedVersion: reAssigned.version,
      idempotencyKey: randomUUID(),
      evidence: 'Replaced entire valve collar',
      resolution: 'Permanent replacement completed.',
    })
    expect(r2.resolutionVersion).toBe(2)
    expect(r2.reference).toBe(g.reference)

    // Controlled reopening: legitimate dispute on NEW resolution attempt v2 IS allowed
    const reopened2 = await service.submitFeedback(callerA, g.grievanceId, {
      resolutionVersion: 2,
      decision: 'DISPUTE',
      outcome: 'NOT_RESOLVED',
      dissatisfactionReason: 'PROBLEM_STILL_EXISTS',
      idempotencyKey: randomUUID(),
    })
    expect(reopened2.status).toBe('REOPENED')
    expect(reopened2.reference).toBe(g.reference)
    expect(escalations).toHaveLength(2)

    // Wait: r1 must remain untouched in resolution history
    const detail = await service.getGrievanceDetail(callerA, g.grievanceId)
    expect(detail.resolutions).toHaveLength(2)
    expect(detail.feedback).toHaveLength(2)
    expect(r1.resolutionVersion).toBe(1)
  })
})
