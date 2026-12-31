import { cosineSimilarity, extractSearchTokens } from '../history/index.js'
import { DomainError } from '../policy/index.js'
import {
  CATEGORY_MATCH_PROFILES,
  DEFAULT_GROUPING_WEIGHTS,
  DEFAULT_INCIDENT_THRESHOLDS,
  type CandidatePairEvaluation,
  type CategoryMatchProfile,
  type GroupingDecisionBand,
  type GroupingWeights,
  type IncidentThresholds,
  type MultiFactorScoreResult,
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

// Only verified/confirmed closure counts as a completed prior repair for recurrence detection.
// Unconfirmed RESOLVED or disputed REOPENED cases are NOT treated as repaired incidents.
const TERMINAL_STATUSES = new Set(['CLOSED'])

// Real category pairs that may share an underlying cause without being duplicate reports.
const RELATED_CATEGORY_PAIRS: ReadonlySet<string> = new Set([
  'C001:C003', // Damaged road / pothole <-> Pipeline leakage
  'C001:C008', // Damaged road <-> Blocked drainage
  'C003:C005', // Pipeline leakage <-> Water quality concern
  'C008:C027', // Blocked drainage <-> Localised flooding
])

export function areRelatedCategories(catA: string | null | undefined, catB: string | null | undefined): boolean {
  if (!catA || !catB || catA === catB) return false
  const pair = [catA, catB].sort().join(':')
  return RELATED_CATEGORY_PAIRS.has(pair)
}

export function resolveCategoryMatchProfile(
  categoryId: string | null | undefined,
  fallback: IncidentThresholds = DEFAULT_INCIDENT_THRESHOLDS,
): CategoryMatchProfile {
  if (categoryId && CATEGORY_MATCH_PROFILES[categoryId]) {
    return CATEGORY_MATCH_PROFILES[categoryId]!
  }
  return {
    label: 'Default civic category',
    duplicateWindowDays: fallback.duplicateWindowDays,
    recurrenceWindowDays: fallback.recurrenceWindowDays,
    approximateRadiusMeters: null,
    requireAssetMatchWhenPresent: false,
  }
}

export type ExtractedAssetId = {
  readonly kind: 'POLE' | 'FEEDER' | 'PIPE' | 'METER' | 'SHOP' | 'GENERIC'
  readonly value: string
}

const ASSET_PATTERNS: ReadonlyArray<{ kind: ExtractedAssetId['kind']; re: RegExp }> = [
  { kind: 'POLE', re: /\b(?:pole|lamp\s*post|खांब|पोल)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,2}\d{1,6})\b/giu },
  { kind: 'FEEDER', re: /\b(?:feeder|substation|फीडर)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,2}\d{1,6})\b/giu },
  { kind: 'PIPE', re: /\b(?:pipe(?:line)?|valve|लाइन)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,2}\d{1,6})\b/giu },
  { kind: 'METER', re: /\b(?:meter|मीटर)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,2}\d{1,6})\b/giu },
  { kind: 'SHOP', re: /\b(?:ration\s*shop|shop|fps)\s*(?:no\.?|number|#|-)?\s*([a-z]{0,2}\d{1,6})\b/giu },
]

export function extractAssetIdentifiers(text: string): ExtractedAssetId[] {
  const found = new Map<string, ExtractedAssetId>()
  for (const { kind, re } of ASSET_PATTERNS) {
    re.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      const value = match[1]?.toUpperCase()
      if (!value) continue
      found.set(`${kind}:${value}`, { kind, value })
    }
  }
  return [...found.values()]
}

export function compareAssetIdentifiers(
  idsA: readonly ExtractedAssetId[],
  idsB: readonly ExtractedAssetId[],
): { contradictory: boolean; matched: boolean; present: boolean; score: number } {
  // Missing asset identifiers must never inflate confidence scores.
  if (idsA.length === 0 || idsB.length === 0) {
    return { contradictory: false, matched: false, present: false, score: 0 }
  }
  let matched = false
  let contradictory = false
  const byKindB = new Map<ExtractedAssetId['kind'], Set<string>>()
  for (const item of idsB) {
    const set = byKindB.get(item.kind) ?? new Set<string>()
    set.add(item.value)
    byKindB.set(item.kind, set)
  }
  for (const item of idsA) {
    const peerValues = byKindB.get(item.kind)
    if (!peerValues) continue
    if (peerValues.has(item.value)) {
      matched = true
    } else {
      contradictory = true
    }
  }
  if (contradictory && !matched) return { contradictory: true, matched: false, present: true, score: 0 }
  if (matched) return { contradictory: false, matched: true, present: true, score: 1 }
  return { contradictory: false, matched: false, present: false, score: 0 }
}

export function computeMultiFactorGroupingScore(input: {
  readonly semanticScore: number
  readonly geographicMatch: boolean
  readonly missingLocation: boolean
  readonly categoryCompatible: boolean
  readonly relatedCategory: boolean
  readonly temporalDeltaHours: number
  readonly duplicateWindowHours: number
  readonly assetScore: number
  readonly weights?: GroupingWeights
  readonly autoGroupThreshold?: number
  readonly reviewThreshold?: number
}): MultiFactorScoreResult {
  const weights = input.weights ?? DEFAULT_GROUPING_WEIGHTS
  const semantic = Math.max(0, Math.min(1, input.semanticScore))
  const geographic = input.missingLocation ? 0 : input.geographicMatch ? 1 : 0
  const category = input.categoryCompatible ? 1 : input.relatedCategory ? 0.5 : 0
  const windowHours = Math.max(1, input.duplicateWindowHours)
  const temporal =
    input.temporalDeltaHours <= windowHours
      ? roundScore(Math.max(0, 1 - (input.temporalDeltaHours / windowHours) * 0.25))
      : 0
  const asset = Math.max(0, Math.min(1, input.assetScore))

  const compositeScore = roundScore(
    semantic * weights.semantic +
      geographic * weights.geographic +
      category * weights.category +
      temporal * weights.temporal +
      asset * weights.asset,
  )

  const autoT = input.autoGroupThreshold ?? DEFAULT_INCIDENT_THRESHOLDS.autoGroupScore ?? 0.90
  const reviewT = input.reviewThreshold ?? DEFAULT_INCIDENT_THRESHOLDS.reviewScore ?? 0.75
  const band: GroupingDecisionBand =
    compositeScore >= autoT
      ? 'AUTO_GROUP_ELIGIBLE'
      : compositeScore >= reviewT
        ? 'HUMAN_REVIEW_RECOMMENDED'
        : 'KEEP_SEPARATE'

  return {
    compositeScore,
    band,
    weights,
    signals: {
      semantic: roundScore(semantic),
      geographic,
      category,
      temporal,
      asset: roundScore(asset),
    },
    heuristicOnly: true,
  }
}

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

  const categoryProfile = resolveCategoryMatchProfile(source.categoryId, thresholds)
  const effectiveDuplicateWindowDays =
    source.categoryId && CATEGORY_MATCH_PROFILES[source.categoryId]
      ? Math.min(thresholds.duplicateWindowDays, categoryProfile.duplicateWindowDays)
      : thresholds.duplicateWindowDays
  const effectiveRecurrenceWindowDays =
    source.categoryId && CATEGORY_MATCH_PROFILES[source.categoryId]
      ? Math.min(thresholds.recurrenceWindowDays, categoryProfile.recurrenceWindowDays)
      : thresholds.recurrenceWindowDays

  const sourceMs = Date.parse(source.submittedAt)
  const candidateMs = Date.parse(candidate.submittedAt)
  const temporalDeltaHours =
    Number.isFinite(sourceMs) && Number.isFinite(candidateMs)
      ? Math.round((Math.abs(sourceMs - candidateMs) / 3_600_000) * 100) / 100
      : 0
  const withinDuplicateWindow = temporalDeltaHours <= effectiveDuplicateWindowDays * 24
  const withinRecurrenceWindow = temporalDeltaHours <= effectiveRecurrenceWindowDays * 24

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

  // Sensitive or identity-hiding grievances must never be automatically grouped.
  if (source.sensitive || candidate.sensitive || source.identityHiding || candidate.identityHiding) {
    return {
      matched: false,
      reason: 'SENSITIVE_PROTECTED',
      evidence: {
        ...baseEvidence,
        explanation:
          'Sensitive or identity-protected grievance excluded from automatic incident grouping.',
      },
    }
  }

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

  const assetsA = [
    ...extractAssetIdentifiers(`${source.description} ${source.broadLocation ?? ''}`),
    ...(source.assetIds ?? []).map(v => ({ kind: 'GENERIC' as const, value: v.toUpperCase() })),
  ]
  const assetsB = [
    ...extractAssetIdentifiers(`${candidate.description} ${candidate.broadLocation ?? ''}`),
    ...(candidate.assetIds ?? []).map(v => ({ kind: 'GENERIC' as const, value: v.toUpperCase() })),
  ]
  const assetCheck = compareAssetIdentifiers(assetsA, assetsB)
  if (assetCheck.contradictory) {
    return {
      matched: false,
      reason: 'CONTRADICTORY_ASSET',
      evidence: {
        ...baseEvidence,
        explanation:
          'Contradictory infrastructure asset identifiers found for the same locality; grievances are kept separate.',
      },
    }
  }

  if (thresholds.requireCompatibleCategory && !categoryCompatible) {
    if (areRelatedCategories(source.categoryId, candidate.categoryId)) {
      return {
        matched: false,
        reason: 'RELATED_CAUSE',
        evidence: {
          ...baseEvidence,
          explanation:
            'Different categories at the same location may share a related cause; kept separate from automatic duplicate grouping.',
        },
      }
    }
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
  const semanticSignal = semanticSimilarity !== null ? semanticSimilarity : (keywordOverlap ?? 0)
  const multiFactor = computeMultiFactorGroupingScore({
    semanticScore: semanticSignal,
    geographicMatch: locationMatch,
    missingLocation,
    categoryCompatible,
    relatedCategory: false,
    temporalDeltaHours,
    duplicateWindowHours: effectiveDuplicateWindowDays * 24,
    assetScore: assetCheck.score,
    ...(thresholds.autoGroupScore !== undefined ? { autoGroupThreshold: thresholds.autoGroupScore } : {}),
    ...(thresholds.reviewScore !== undefined ? { reviewThreshold: thresholds.reviewScore } : {}),
  })
  const score = semanticSignal
  const scoreSummary =
    semanticSimilarity !== null
      ? `semantic cosine ${semanticSimilarity}`
      : `keyword overlap fallback ${keywordOverlap ?? 0}`
  const timingSummary = isDuplicate
    ? `within ${effectiveDuplicateWindowDays}d duplicate window (${temporalDeltaHours}h apart)`
    : priorCaseClosed
      ? `prior report already closed after verified repair; recorded as distinct recurring incident (${temporalDeltaHours}h apart)`
      : `outside ${effectiveDuplicateWindowDays}d duplicate window but within ${effectiveRecurrenceWindowDays}d recurrence window (${temporalDeltaHours}h apart)`

  return {
    matched: true,
    relation,
    incidentKind,
    score,
    normalizedLocation: normA,
    displayLocation: source.broadLocation!.trim(),
    evidence: {
      ...baseEvidence,
      thresholds: {
        ...thresholdSummary,
        duplicateWindowDays: effectiveDuplicateWindowDays,
        recurrenceWindowDays: effectiveRecurrenceWindowDays,
      },
      explanation: `Candidate ${relation === 'DUPLICATE_CANDIDATE' ? 'duplicate' : 'recurring incident'}: matching category and broad locality, ${scoreSummary}, heuristic ${multiFactor.compositeScore} (${multiFactor.band}), ${timingSummary}. Individual IDs preserved pending human decision.`,
    },
  }
}
