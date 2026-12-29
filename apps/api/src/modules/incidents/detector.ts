import { cosineSimilarity, extractSearchTokens } from '../history/index.js'
import { DomainError } from '../policy/index.js'
import {
  DEFAULT_INCIDENT_THRESHOLDS,
  type CandidatePairEvaluation,
  type IncidentThresholds,
  type OperationalGrievance,
} from './types.js'

export const DEFAULT_GRIEVANCE_EMBEDDING_VERSION = 'v1-grievance'

const MISSING_LOCATION_MARKERS = new Set([
  'unknown',
  'na',
  'n a',
  'none',
  'nil',
  'null',
  'unspecified',
  'not provided',
  'not specified',
  'tbd',
])

const TERMINAL_STATUSES = new Set(['RESOLVED', 'CLOSED'])

export function resolveIncidentThresholds(overrides?: Partial<IncidentThresholds>): IncidentThresholds {
  const merged: IncidentThresholds = {
    semanticSimilarity: overrides?.semanticSimilarity ?? DEFAULT_INCIDENT_THRESHOLDS.semanticSimilarity,
    duplicateWindowDays: overrides?.duplicateWindowDays ?? DEFAULT_INCIDENT_THRESHOLDS.duplicateWindowDays,
    recurrenceWindowDays: overrides?.recurrenceWindowDays ?? DEFAULT_INCIDENT_THRESHOLDS.recurrenceWindowDays,
    minKeywordOverlap: overrides?.minKeywordOverlap ?? DEFAULT_INCIDENT_THRESHOLDS.minKeywordOverlap,
    requireCompatibleCategory:
      overrides?.requireCompatibleCategory ?? DEFAULT_INCIDENT_THRESHOLDS.requireCompatibleCategory,
    maxCandidatesPerGrievance:
      overrides?.maxCandidatesPerGrievance ?? DEFAULT_INCIDENT_THRESHOLDS.maxCandidatesPerGrievance,
  }

  if (!Number.isFinite(merged.semanticSimilarity) || merged.semanticSimilarity < 0 || merged.semanticSimilarity > 1) {
    throw new DomainError('VALIDATION', 'Invalid semanticSimilarity threshold')
  }
  if (!Number.isFinite(merged.minKeywordOverlap) || merged.minKeywordOverlap < 0 || merged.minKeywordOverlap > 1) {
    throw new DomainError('VALIDATION', 'Invalid minKeywordOverlap threshold')
  }
  if (!Number.isFinite(merged.duplicateWindowDays) || merged.duplicateWindowDays <= 0) {
    throw new DomainError('VALIDATION', 'Invalid duplicateWindowDays threshold')
  }
  if (
    !Number.isFinite(merged.recurrenceWindowDays) ||
    merged.recurrenceWindowDays < merged.duplicateWindowDays
  ) {
    throw new DomainError('VALIDATION', 'recurrenceWindowDays must be >= duplicateWindowDays')
  }
  if (
    !Number.isInteger(merged.maxCandidatesPerGrievance) ||
    merged.maxCandidatesPerGrievance < 1 ||
    merged.maxCandidatesPerGrievance > 100
  ) {
    throw new DomainError('VALIDATION', 'Invalid maxCandidatesPerGrievance threshold')
  }
  return merged
}

export function normalizeBroadLocation(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const normalized = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (normalized.length < 2) return null
  if (MISSING_LOCATION_MARKERS.has(normalized)) return null
  return normalized
}

export function computeKeywordOverlap(textA: string, textB: string): number | null {
  const tokensA = new Set(extractSearchTokens(textA))
  const tokensB = new Set(extractSearchTokens(textB))
  if (tokensA.size === 0 || tokensB.size === 0) return null
  let intersection = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++
  }
  const union = tokensA.size + tokensB.size - intersection
  return union === 0 ? null : intersection / union
}

function roundScore(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function computeSemanticSimilarity(
  source: OperationalGrievance,
  candidate: OperationalGrievance,
): number | null {
  const a = source.embedding
  const b = candidate.embedding
  if (!a || !b) return null
  if (a.model !== b.model || a.dimensions !== b.dimensions) return null
  if (a.values.length !== a.dimensions || b.values.length !== b.dimensions) return null
  try {
    return roundScore(cosineSimilarity(a.values, b.values))
  } catch {
    return null
  }
}

export function buildGrievanceEmbeddingText(grievance: OperationalGrievance): string {
  const parts = [grievance.description.trim()]
  if (grievance.categoryId) parts.push(`Category: ${grievance.categoryId}`)
  const loc = grievance.broadLocation?.trim()
  if (loc) parts.push(`Location: ${loc}`)
  return parts.join('\n').slice(0, 3000)
}

export function evaluateCandidatePair(
  source: OperationalGrievance,
  candidate: OperationalGrievance,
  thresholds: IncidentThresholds,
): CandidatePairEvaluation {
  const thresholdSummary = {
    semanticSimilarity: thresholds.semanticSimilarity,
    duplicateWindowDays: thresholds.duplicateWindowDays,
    recurrenceWindowDays: thresholds.recurrenceWindowDays,
    minKeywordOverlap: thresholds.minKeywordOverlap,
  }

  const sourceMs = Date.parse(source.submittedAt)
  const candidateMs = Date.parse(candidate.submittedAt)
  const temporalDeltaHours =
    Number.isFinite(sourceMs) && Number.isFinite(candidateMs)
      ? Math.round((Math.abs(sourceMs - candidateMs) / 3_600_000) * 100) / 100
      : 0
  const withinDuplicateWindow = temporalDeltaHours <= thresholds.duplicateWindowDays * 24
  const withinRecurrenceWindow = temporalDeltaHours <= thresholds.recurrenceWindowDays * 24

  const earlier =
    Number.isFinite(sourceMs) && Number.isFinite(candidateMs) && candidateMs <= sourceMs
      ? candidate
      : source
  const priorCaseClosed = TERMINAL_STATUSES.has(earlier.status)

  if (source.grievanceId === candidate.grievanceId) {
    return {
      matched: false,
      reason: 'SELF',
      evidence: {
        retrievalMode: 'NONE',
        semanticSimilarity: null,
        keywordOverlap: null,
        locationMatch: false,
        missingLocation: false,
        categoryCompatible: false,
        temporalDeltaHours: 0,
        withinDuplicateWindow: false,
        withinRecurrenceWindow: false,
        priorCaseClosed,
        comparedToGrievanceId: candidate.grievanceId,
        thresholds: thresholdSummary,
        explanation: 'Skipped self comparison.',
      },
    }
  }

  const normA = normalizeBroadLocation(source.broadLocation)
  const normB = normalizeBroadLocation(candidate.broadLocation)
  const missingLocation = normA === null || normB === null
  const locationMatch = !missingLocation && normA === normB
  const categoryCompatible = Boolean(
    source.categoryId && candidate.categoryId && source.categoryId === candidate.categoryId,
  )

  const semanticSimilarity = computeSemanticSimilarity(source, candidate)
  const keywordOverlapRaw = computeKeywordOverlap(source.description, candidate.description)
  const keywordOverlap = keywordOverlapRaw === null ? null : roundScore(keywordOverlapRaw)
  const retrievalMode =
    semanticSimilarity !== null ? 'VECTOR' : keywordOverlap !== null ? 'KEYWORD' : 'NONE'

  const baseEvidence = {
    retrievalMode,
    semanticSimilarity,
    keywordOverlap,
    locationMatch,
    missingLocation,
    categoryCompatible,
    temporalDeltaHours,
    withinDuplicateWindow,
    withinRecurrenceWindow,
    priorCaseClosed,
    comparedToGrievanceId: candidate.grievanceId,
    thresholds: thresholdSummary,
  } as const

  // Missing location must never be silently grouped or merged.
  if (missingLocation) {
    return {
      matched: false,
      reason: 'MISSING_LOCATION',
      evidence: {
        ...baseEvidence,
        explanation:
          'Broad location is missing on one or both grievances; automatic duplicate grouping is blocked pending human review.',
      },
    }
  }

  if (!locationMatch) {
    return {
      matched: false,
      reason: 'DIFFERENT_LOCATION',
      evidence: {
        ...baseEvidence,
        explanation: 'Normalized broad locations do not match; grievances are kept separate.',
      },
    }
  }

  if (thresholds.requireCompatibleCategory && !categoryCompatible) {
    return {
      matched: false,
      reason: 'CATEGORY_MISMATCH',
      evidence: {
        ...baseEvidence,
        explanation: 'Categories do not match for the same broad location; grievances are kept separate.',
      },
    }
  }

  if (!withinRecurrenceWindow) {
    return {
      matched: false,
      reason: 'OUTSIDE_WINDOW',
      evidence: {
        ...baseEvidence,
        explanation: `Time gap (${temporalDeltaHours}h) exceeds recurrence window (${thresholds.recurrenceWindowDays}d).`,
      },
    }
  }

  const meetsSimilarity =
    semanticSimilarity !== null
      ? semanticSimilarity >= thresholds.semanticSimilarity
      : keywordOverlap !== null && keywordOverlap >= thresholds.minKeywordOverlap

  if (!meetsSimilarity) {
    const scoreText =
      semanticSimilarity !== null
        ? `cosine ${semanticSimilarity} < ${thresholds.semanticSimilarity}`
        : keywordOverlap !== null
          ? `keyword overlap ${keywordOverlap} < ${thresholds.minKeywordOverlap}`
          : 'no comparable text signal'
    return {
      matched: false,
      reason: 'LOW_SIMILARITY',
      evidence: {
        ...baseEvidence,
        explanation: `Issue similarity below threshold (${scoreText}); grievances are kept separate.`,
      },
    }
  }

  const isDuplicate = withinDuplicateWindow && !priorCaseClosed
  const relation = isDuplicate ? 'DUPLICATE_CANDIDATE' : 'RECURRING_INSTANCE'
  const incidentKind = isDuplicate ? 'DUPLICATE_CLUSTER' : 'RECURRING_INCIDENT'
  const score = semanticSimilarity !== null ? semanticSimilarity : (keywordOverlap ?? 0)
  const scoreSummary =
    semanticSimilarity !== null
      ? `semantic cosine ${semanticSimilarity}`
      : `keyword overlap fallback ${keywordOverlap ?? 0}`
  const timingSummary = isDuplicate
    ? `within ${thresholds.duplicateWindowDays}d duplicate window (${temporalDeltaHours}h apart)`
    : priorCaseClosed
      ? `prior report already closed/resolved; recorded as distinct recurring incident (${temporalDeltaHours}h apart)`
      : `outside ${thresholds.duplicateWindowDays}d duplicate window but within ${thresholds.recurrenceWindowDays}d recurrence window (${temporalDeltaHours}h apart)`

  return {
    matched: true,
    relation,
    incidentKind,
    score,
    normalizedLocation: normA,
    displayLocation: source.broadLocation!.trim(),
    evidence: {
      ...baseEvidence,
      explanation: `Candidate ${relation === 'DUPLICATE_CANDIDATE' ? 'duplicate' : 'recurring incident'}: matching category and broad locality, ${scoreSummary}, ${timingSummary}. Individual IDs preserved pending human decision.`,
    },
  }
}
