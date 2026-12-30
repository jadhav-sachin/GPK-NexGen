import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  DEPARTMENT_REFERENCE_CODES,
  LEGACY_REFERENCE_RE,
  NEUTRAL_REFERENCE_CODE,
  SHORT_REFERENCE_RE,
  SUPPORTED_REFERENCE_RE,
  createGrievanceService,
  createInMemoryGrievanceStore,
  generateGrievanceReference,
  getRegistrationYear2Digit,
  isReferenceUniqueViolation,
  makeHumanCaller,
  resolveReferencePrefix,
  validateDepartmentCodeMap,
} from '../../Backend/src/modules/grievances/index.js'
import { createSimulatedDispatchAdapter } from '../../Backend/src/modules/dispatch/index.js'
import { createInMemoryPolicyRepository } from '../../Backend/src/modules/policy/index.js'
import type { TrustedProfile } from '../../Backend/src/modules/auth/index.js'
import {
  CATEGORY_MATCH_PROFILES,
  DEFAULT_INCIDENT_THRESHOLDS,
  areRelatedCategories,
  compareAssetIdentifiers,
  computeMultiFactorGroupingScore,
  createInMemoryIncidentStore,
  createIncidentService,
  evaluateCandidatePair,
  extractAssetIdentifiers,
  resolveCategoryMatchProfile,
  type OperationalGrievance,
} from '../../Backend/src/modules/incidents/index.js'

const POLICY_VERSION = 'a'.repeat(64)
const CITIZEN_A = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B = '11111111-1111-4111-8111-222222222222'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'

const citizenA: TrustedProfile = {
  userId: CITIZEN_A,
  role: 'citizen',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
}
const adminProfile: TrustedProfile = {
  userId: ADMIN_ID,
  role: 'admin',
  departmentId: null,
  active: true,
  preferredLanguage: 'en',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: true,
}

function makeOp(overrides: Partial<OperationalGrievance> = {}): OperationalGrievance {
  return {
    grievanceId: randomUUID(),
    reference: 'PW-26-00A7K2',
    citizenId: CITIZEN_A,
    categoryId: 'C001',
    departmentId: 'D001',
    broadLocation: 'Station Road, Nanded',
    description: 'Large pothole near the bus stand causing traffic trouble.',
    status: 'ASSIGNED',
    identityHiding: false,
    sensitive: false,
    submittedAt: '2026-12-20T10:00:00.000Z',
    embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [0.95, 0.05, 0, 0] },
    ...overrides,
  }
}

describe('Phase 01 — Short Permanent Grievance References', () => {
  it('validates all 20 real department codes are unique 2-3 letter uppercase codes', () => {
    expect(Object.keys(DEPARTMENT_REFERENCE_CODES)).toHaveLength(20)
    const check = validateDepartmentCodeMap()
    expect(check.valid).toBe(true)
    expect(check.duplicates).toEqual([])
    expect(check.invalidCodes).toEqual([])
  })

  it('generates WS reference for Water Supply, PW for Public Works, and GN for unknown/sensitive/identity-hiding', () => {
    expect(resolveReferencePrefix({ departmentId: 'D002' })).toBe('WS')
    expect(resolveReferencePrefix({ departmentId: 'D001' })).toBe('PW')
    expect(resolveReferencePrefix({ departmentId: 'D999' })).toBe(NEUTRAL_REFERENCE_CODE)
    expect(resolveReferencePrefix({ departmentId: null })).toBe(NEUTRAL_REFERENCE_CODE)
    expect(resolveReferencePrefix({ departmentId: 'D002', sensitive: true })).toBe(NEUTRAL_REFERENCE_CODE)
    expect(resolveReferencePrefix({ departmentId: 'D017', identityHiding: true })).toBe(NEUTRAL_REFERENCE_CODE)

    const wsRef = generateGrievanceReference({
      departmentId: 'D002',
      submittedAt: '2026-12-30T20:00:00.000Z', // 2026-12-31 IST
    })
    expect(wsRef).toMatch(/^WS-26-[0-9A-HJKMNP-TV-Z]{6}$/)
    expect(SHORT_REFERENCE_RE.test(wsRef)).toBe(true)
    // IST rollover check: 2026-12-31T19:00:00Z is 2027-01-01 00:30 IST
    expect(getRegistrationYear2Digit('2026-12-31T19:00:00.000Z', 'Asia/Kolkata')).toBe('27')
  })

  it('supports legacy GRV and NV references alongside new short departmental references', () => {
    expect(LEGACY_REFERENCE_RE.test('GRV-A1B2C3D4')).toBe(true)
    expect(SUPPORTED_REFERENCE_RE.test('GRV-A1B2C3D4')).toBe(true)
    expect(SUPPORTED_REFERENCE_RE.test('WS-26-00A7K2')).toBe(true)
    expect(SUPPORTED_REFERENCE_RE.test('NV-2026-9001')).toBe(true)
  })

  it('detects PG unique reference constraint violations for bounded retry', () => {
    expect(isReferenceUniqueViolation({ code: '23505', constraint: 'grievances_reference_key' })).toBe(true)
    expect(isReferenceUniqueViolation({ code: '23505', constraint: 'other_key' })).toBe(false)
    expect(isReferenceUniqueViolation(new Error('network timeout'))).toBe(false)
  })

  it('creates WS reference for Water Supply, GN for sensitive, preserves reference on retry and reassignment', async () => {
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
          departmentId: 'D001',
          departmentName: 'Public Works Department',
          serviceScope: 'Roads',
          jurisdictionType: 'District-wide',
          jurisdictionMapping: 'Nanded',
          contactChannel: 'mock',
          mockWebhookId: 'MOCK-D001',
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
    })

    const caller = makeHumanCaller({ profile: citizenA, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
    const key1 = randomUUID()
    const created1 = await service.createGrievance(caller, {
      idempotencyKey: key1,
      categoryId: 'C003',
      description: 'Pipe leaking near Gandhi Chowk',
      broadLocation: 'Gandhi Chowk, Nanded',
    })
    expect(created1.reference).toMatch(/^WS-26-[0-9A-HJKMNP-TV-Z]{6}$/)

    // Retry with same idempotencyKey returns identical grievance & reference
    const retried = await service.createGrievance(caller, {
      idempotencyKey: key1,
      categoryId: 'C003',
      description: 'Pipe leaking near Gandhi Chowk',
      broadLocation: 'Gandhi Chowk, Nanded',
    })
    expect(retried.grievanceId).toBe(created1.grievanceId)
    expect(retried.reference).toBe(created1.reference)

    // Sensitive case uses neutral GN prefix
    const sensitive = await service.createGrievance(caller, {
      idempotencyKey: randomUUID(),
      categoryId: 'C017',
      description: 'Confidential safety concern',
      broadLocation: 'Nanded',
    })
    expect(sensitive.reference).toMatch(/^GN-26-[0-9A-HJKMNP-TV-Z]{6}$/)

    // Reassignment preserves original permanent reference
    const adminCaller = makeHumanCaller({ profile: adminProfile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
    const assigned = await service.assignGrievance(adminCaller, created1.grievanceId, {
      expectedVersion: created1.version,
      idempotencyKey: randomUUID(),
      departmentId: 'D001',
      reason: 'Cross-department road repair coordination',
    })
    expect(assigned.reference).toBe(created1.reference)
    expect(assigned.departmentId).toBe('D001')
  })
})

describe('Phase 01 — Intelligent Multi-Factor Grouping', () => {
  it('groups same pothole with different wording in same location', () => {
    const a = makeOp({ description: 'Deep pothole near Station Road bus stand' })
    const b = makeOp({
      citizenId: CITIZEN_B,
      description: 'Road damaged badly outside bus stand on Station Road',
      embedding: { model: 'gemini-embedding-001', dimensions: 4, values: [0.94, 0.06, 0, 0] },
    })
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(true)
    if (res.matched) {
      expect(res.relation).toBe('DUPLICATE_CANDIDATE')
      expect(res.incidentKind).toBe('DUPLICATE_CLUSTER')
    }
  })

  it('keeps same title in different locations separate', () => {
    const a = makeOp({ broadLocation: 'Station Road, Nanded' })
    const b = makeOp({ broadLocation: 'Shivaji Nagar, Nanded' })
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(false)
    if (!res.matched) expect(res.reason).toBe('DIFFERENT_LOCATION')
  })

  it('flags related categories (water leakage C003 <-> damaged road C001) as RELATED_CAUSE instead of duplicate', () => {
    expect(areRelatedCategories('C001', 'C003')).toBe(true)
    const a = makeOp({ categoryId: 'C003', departmentId: 'D002' })
    const b = makeOp({ categoryId: 'C001', departmentId: 'D001' })
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(false)
    if (!res.matched) expect(res.reason).toBe('RELATED_CAUSE')
  })

  it('keeps same locality with contradictory asset identifiers separate', () => {
    const idsA = extractAssetIdentifiers('Streetlight pole #12 is not working near park')
    const idsB = extractAssetIdentifiers('Streetlight pole #47 is out near park')
    expect(compareAssetIdentifiers(idsA, idsB).contradictory).toBe(true)

    const a = makeOp({
      categoryId: 'C009',
      departmentId: 'D005',
      description: 'Streetlight pole #12 is not working near park',
    })
    const b = makeOp({
      categoryId: 'C009',
      departmentId: 'D005',
      description: 'Streetlight pole #47 is out near park',
    })
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(false)
    if (!res.matched) expect(res.reason).toBe('CONTRADICTORY_ASSET')
  })

  it('marks same issue after verified repair as RECURRING_INSTANCE rather than duplicate', () => {
    const a = makeOp({ status: 'CLOSED', submittedAt: '2026-12-01T10:00:00.000Z' })
    const b = makeOp({ status: 'ASSIGNED', submittedAt: '2026-12-05T10:00:00.000Z' })
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(true)
    if (res.matched) {
      expect(res.relation).toBe('RECURRING_INSTANCE')
      expect(res.incidentKind).toBe('RECURRING_INCIDENT')
    }
  })

  it('blocks automatic grouping when location is missing or grievance is sensitive', async () => {
    const missing = makeOp({ broadLocation: null })
    const peer = makeOp()
    const rMissing = evaluateCandidatePair(missing, peer, DEFAULT_INCIDENT_THRESHOLDS)
    expect(rMissing.matched).toBe(false)
    if (!rMissing.matched) expect(rMissing.reason).toBe('MISSING_LOCATION')

    const sensitiveG = makeOp({ sensitive: true, identityHiding: true, categoryId: 'C017', departmentId: 'D017' })
    const rSens = evaluateCandidatePair(sensitiveG, peer, DEFAULT_INCIDENT_THRESHOLDS)
    expect(rSens.matched).toBe(false)
    if (!rSens.matched) expect(rSens.reason).toBe('SENSITIVE_PROTECTED')

    const incidentStore = createInMemoryIncidentStore({ grievances: [sensitiveG, peer] })
    const service = createIncidentService({ store: incidentStore })
    const summary = await service.detectCandidatesForGrievance(sensitiveG.grievanceId)
    expect(summary.skippedReason).toBe('SENSITIVE_PROTECTED')
    expect(summary.proposedIncidents).toHaveLength(0)
  })

  it('distinguishes CLOSED verified repair from unconfirmed RESOLVED or disputed REOPENED cases', () => {
    const resolvedUnconfirmed = makeOp({ status: 'RESOLVED', submittedAt: '2026-12-01T10:00:00.000Z' })
    const followUp = makeOp({ status: 'ASSIGNED', submittedAt: '2026-12-02T10:00:00.000Z' })
    const rResolved = evaluateCandidatePair(resolvedUnconfirmed, followUp, DEFAULT_INCIDENT_THRESHOLDS)
    expect(rResolved.matched).toBe(true)
    if (rResolved.matched) {
      expect(rResolved.evidence.priorCaseClosed).toBe(false)
      expect(rResolved.relation).toBe('DUPLICATE_CANDIDATE')
      expect(rResolved.evidence.explanation).toContain('heuristic ')
    }

    const disputed = makeOp({ status: 'REOPENED', submittedAt: '2026-12-01T10:00:00.000Z' })
    const rReopened = evaluateCandidatePair(disputed, followUp, DEFAULT_INCIDENT_THRESHOLDS)
    expect(rReopened.matched).toBe(true)
    if (rReopened.matched) {
      expect(rReopened.evidence.priorCaseClosed).toBe(false)
    }
  })

  it('does not inflate asset score when asset IDs are missing and uses GENERIC kind for untyped assetIds', () => {
    expect(compareAssetIdentifiers([], []).score).toBe(0)
    expect(compareAssetIdentifiers([], []).present).toBe(false)

    const poleG = makeOp({
      categoryId: 'C009',
      departmentId: 'D005',
      description: 'Streetlight pole #12 is out near park',
    })
    const untypedG = makeOp({
      categoryId: 'C009',
      departmentId: 'D005',
      description: 'Streetlight is out near park',
      assetIds: ['ASSET-99'],
    })
    // Untyped generic assetId does not falsely contradict pole #12
    const r = evaluateCandidatePair(poleG, untypedG, DEFAULT_INCIDENT_THRESHOLDS)
    expect(r.matched).toBe(true)
  })

  it('applies category-specific duplicate window (C003 pipe leak = 3d) inside evaluateCandidatePair', () => {
    const a = makeOp({ categoryId: 'C003', departmentId: 'D002', submittedAt: '2026-12-01T10:00:00.000Z' })
    const b = makeOp({ categoryId: 'C003', departmentId: 'D002', submittedAt: '2026-12-06T10:00:00.000Z' }) // 5d > 3d
    const res = evaluateCandidatePair(a, b, DEFAULT_INCIDENT_THRESHOLDS)
    expect(res.matched).toBe(true)
    if (res.matched) {
      expect(res.evidence.thresholds.duplicateWindowDays).toBe(3)
      expect(res.evidence.withinDuplicateWindow).toBe(false)
      expect(res.relation).toBe('RECURRING_INSTANCE')
    }
  })

  it('uses category-specific windows and 35/30/15/10/10 multi-factor heuristic scoring', () => {
    expect(CATEGORY_MATCH_PROFILES.C003?.duplicateWindowDays).toBe(3)
    expect(CATEGORY_MATCH_PROFILES.C004?.duplicateWindowDays).toBe(1)
    expect(resolveCategoryMatchProfile('C006').duplicateWindowDays).toBe(2)

    const auto = computeMultiFactorGroupingScore({
      semanticScore: 0.96,
      geographicMatch: true,
      missingLocation: false,
      categoryCompatible: true,
      relatedCategory: false,
      temporalDeltaHours: 4,
      duplicateWindowHours: 72,
      assetScore: 1,
    })
    expect(auto.band).toBe('AUTO_GROUP_ELIGIBLE')
    expect(auto.compositeScore).toBeGreaterThanOrEqual(0.9)

    const review = computeMultiFactorGroupingScore({
      semanticScore: 0.80,
      geographicMatch: true,
      missingLocation: false,
      categoryCompatible: true,
      relatedCategory: false,
      temporalDeltaHours: 24,
      duplicateWindowHours: 72,
      assetScore: 0.5,
    })
    expect(review.band).toBe('HUMAN_REVIEW_RECOMMENDED')

    const separate = computeMultiFactorGroupingScore({
      semanticScore: 0.40,
      geographicMatch: false,
      missingLocation: false,
      categoryCompatible: true,
      relatedCategory: false,
      temporalDeltaHours: 48,
      duplicateWindowHours: 72,
      assetScore: 0,
    })
    expect(separate.band).toBe('KEEP_SEPARATE')
  })
})
