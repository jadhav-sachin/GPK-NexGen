import type {
  Incident,
  IncidentKind,
  IncidentStatus,
  MemberEvidence,
  MemberRelation,
} from '@nivaran/contracts'
import type { AuditEventDto, GrievanceStatus } from '../grievances/index.js'

export type MemberState = 'CANDIDATE' | 'CONFIRMED' | 'REJECTED'

export type IncidentThresholds = {
  readonly semanticSimilarity: number
  readonly duplicateWindowDays: number
  readonly recurrenceWindowDays: number
  readonly minKeywordOverlap: number
  readonly requireCompatibleCategory: boolean
  readonly maxCandidatesPerGrievance: number
  readonly autoGroupScore?: number
  readonly reviewScore?: number
}

export type GroupingWeights = {
  readonly semantic: number
  readonly geographic: number
  readonly category: number
  readonly temporal: number
  readonly asset: number
}

export const DEFAULT_GROUPING_WEIGHTS: GroupingWeights = Object.freeze({
  semantic: 0.35,
  geographic: 0.30,
  category: 0.15,
  temporal: 0.10,
  asset: 0.10,
})

export type CategoryMatchProfile = {
  readonly label: string
  readonly duplicateWindowDays: number
  readonly recurrenceWindowDays: number
  readonly approximateRadiusMeters: number | null
  readonly requireAssetMatchWhenPresent: boolean
}

/**
 * Category-aware matching rules keyed to real IDs from `data/source/grievance_category_master.csv`.
 */
export const CATEGORY_MATCH_PROFILES: Readonly<Record<string, CategoryMatchProfile>> = Object.freeze({
  C001: { label: 'Pothole / damaged road', duplicateWindowDays: 7, recurrenceWindowDays: 90, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: false },
  C002: { label: 'Footpath / sidewalk damage', duplicateWindowDays: 7, recurrenceWindowDays: 90, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: false },
  C003: { label: 'Pipeline leakage', duplicateWindowDays: 3, recurrenceWindowDays: 60, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: true },
  C004: { label: 'Irregular water supply', duplicateWindowDays: 1, recurrenceWindowDays: 30, approximateRadiusMeters: null, requireAssetMatchWhenPresent: false },
  C005: { label: 'Water quality concern', duplicateWindowDays: 2, recurrenceWindowDays: 45, approximateRadiusMeters: null, requireAssetMatchWhenPresent: false },
  C006: { label: 'Missed waste collection', duplicateWindowDays: 2, recurrenceWindowDays: 30, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: false },
  C007: { label: 'Open dumping / litter', duplicateWindowDays: 2, recurrenceWindowDays: 30, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: false },
  C008: { label: 'Blocked drainage', duplicateWindowDays: 3, recurrenceWindowDays: 60, approximateRadiusMeters: 50, requireAssetMatchWhenPresent: false },
  C009: { label: 'Streetlight not working', duplicateWindowDays: 7, recurrenceWindowDays: 90, approximateRadiusMeters: 30, requireAssetMatchWhenPresent: true },
  C027: { label: 'Localised flooding / storm damage', duplicateWindowDays: 2, recurrenceWindowDays: 60, approximateRadiusMeters: null, requireAssetMatchWhenPresent: false },
})

export type GroupingDecisionBand = 'AUTO_GROUP_ELIGIBLE' | 'HUMAN_REVIEW_RECOMMENDED' | 'KEEP_SEPARATE'

export type MultiFactorScoreResult = {
  readonly compositeScore: number
  readonly band: GroupingDecisionBand
  readonly weights: GroupingWeights
  readonly signals: {
    readonly semantic: number
    readonly geographic: number
    readonly category: number
    readonly temporal: number
    readonly asset: number
  }
  readonly heuristicOnly: true
}

export const DEFAULT_INCIDENT_THRESHOLDS: IncidentThresholds = {
  semanticSimilarity: 0.8,
  duplicateWindowDays: 7,
  recurrenceWindowDays: 90,
  minKeywordOverlap: 0.5,
  requireCompatibleCategory: true,
  maxCandidatesPerGrievance: 20,
  autoGroupScore: 0.90,
  reviewScore: 0.75,
}

export type GrievanceEmbeddingRecord = {
  readonly grievanceId: string
  readonly model: string
  readonly dimensions: number
  readonly embeddingVersion: string
  readonly contentHash: string
  readonly embedding: readonly number[]
  readonly indexedAt: string
}

/**
 * Operational grievance fields only — strictly excludes citizen identity,
 * contact details, and exact location records.
 */
export type OperationalGrievance = {
  readonly grievanceId: string
  readonly reference: string
  readonly citizenId: string
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly broadLocation: string | null
  readonly description: string
  readonly status: GrievanceStatus
  readonly identityHiding: boolean
  readonly sensitive?: boolean
  readonly assetIds?: readonly string[]
  readonly submittedAt: string
  readonly embedding?: {
    readonly model: string
    readonly dimensions: number
    readonly values: readonly number[]
  } | null
}

export type NonMatchReason =
  | 'SELF'
  | 'MISSING_LOCATION'
  | 'DIFFERENT_LOCATION'
  | 'CATEGORY_MISMATCH'
  | 'RELATED_CAUSE'
  | 'CONTRADICTORY_ASSET'
  | 'SENSITIVE_PROTECTED'
  | 'OUTSIDE_WINDOW'
  | 'LOW_SIMILARITY'

export type CandidatePairEvaluation =
  | {
      readonly matched: true
      readonly relation: MemberRelation
      readonly incidentKind: IncidentKind
      readonly score: number
      readonly evidence: MemberEvidence
      readonly normalizedLocation: string
      readonly displayLocation: string
    }
  | {
      readonly matched: false
      readonly reason: NonMatchReason
      readonly evidence: MemberEvidence
    }

export type StoredIncident = {
  readonly incidentId: string
  readonly kind: IncidentKind
  readonly status: IncidentStatus
  readonly categoryId: string | null
  readonly departmentId: string | null
  readonly broadLocation: string
  readonly displayLocation: string
  readonly evidenceSummary: string
  readonly windowDays: number
  readonly version: number
  readonly createdAt: string
  readonly updatedAt: string
}

export type StoredIncidentMember = {
  readonly incidentId: string
  readonly grievanceId: string
  readonly state: MemberState
  readonly relation: MemberRelation
  readonly score: number | null
  readonly evidence: MemberEvidence
  readonly reviewerId: string | null
  readonly decisionReason: string | null
  readonly reviewedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
  // Hydrated operational fields (never identity PII)
  readonly reference: string
  readonly citizenId: string
  readonly departmentId: string | null
  readonly grievanceStatus: GrievanceStatus
  readonly identityHiding: boolean
  readonly submittedAt: string
}

export type StoredIncidentWithMembers = StoredIncident & {
  readonly members: readonly StoredIncidentMember[]
}

export type CandidateProposalSummary = {
  readonly grievanceId: string
  readonly skippedReason: 'MISSING_LOCATION' | 'SENSITIVE_PROTECTED' | null
  readonly evaluatedCount: number
  readonly rejectedSkippedCount: number
  readonly proposedIncidents: readonly Incident[]
  readonly rejectedCandidates: ReadonlyArray<{
    readonly grievanceId: string
    readonly reason: NonMatchReason
    readonly evidence: MemberEvidence
  }>
}

export type ListIncidentsFilter = {
  readonly cursor?: { readonly at: string; readonly id: string } | null
  readonly limit: number
}

export type IncidentIdempotencyRecord = {
  readonly scope: string
  readonly callerId: string
  readonly idempotencyKey: string
  readonly requestHash: string
  readonly statusCode: number
  readonly responseBody: unknown
}

export interface IncidentTx {
  getIdempotency(scope: string, callerId: string, key: string): Promise<IncidentIdempotencyRecord | null>
  saveIdempotency(record: IncidentIdempotencyRecord): Promise<void>

  getIncidentForUpdate(incidentId: string): Promise<StoredIncidentWithMembers | null>
  findMatchingIncidentForUpdate(params: {
    readonly categoryId: string | null
    readonly broadLocation: string
    readonly kind: IncidentKind
  }): Promise<StoredIncidentWithMembers | null>

  insertIncident(record: StoredIncident): Promise<StoredIncident>
  updateIncidentVersioned(
    incidentId: string,
    expectedVersion: number,
    patch: {
      readonly status?: IncidentStatus
      readonly evidenceSummary?: string
      readonly windowDays?: number
      readonly updatedAt: string
    },
  ): Promise<StoredIncident | null>

  insertMember(record: {
    readonly incidentId: string
    readonly grievanceId: string
    readonly state: MemberState
    readonly relation: MemberRelation
    readonly score: number | null
    readonly evidence: MemberEvidence
    readonly at: string
  }): Promise<void>

  updateMemberDecision(params: {
    readonly incidentId: string
    readonly grievanceId: string
    readonly state: 'CONFIRMED' | 'REJECTED'
    readonly reviewerId: string
    readonly decisionReason: string
    readonly reviewedAt: string
  }): Promise<boolean>

  hasConfirmedMembershipElsewhere(grievanceId: string, excludeIncidentId: string): Promise<boolean>
  hasRejectedPair(grievanceIdA: string, grievanceIdB: string): Promise<boolean>

  insertAuditLog(entry: AuditEventDto & { readonly actorId: string; readonly decisionSummary: string }): Promise<void>
}

export interface IncidentStore {
  withTransaction<T>(fn: (tx: IncidentTx) => Promise<T>): Promise<T>
  getOperationalGrievance(grievanceId: string, model?: string): Promise<OperationalGrievance | null>
  listPeerGrievances(params: {
    readonly excludeGrievanceId: string
    readonly sinceIso: string
    readonly untilIso: string
    readonly categoryId?: string | null
    readonly model?: string | undefined
    readonly limit: number
  }): Promise<OperationalGrievance[]>
  upsertGrievanceEmbedding(record: GrievanceEmbeddingRecord): Promise<void>
  getIncident(incidentId: string): Promise<StoredIncidentWithMembers | null>
  listIncidents(filter: ListIncidentsFilter): Promise<{
    readonly items: StoredIncidentWithMembers[]
    readonly nextCursor: string | null
  }>
}
