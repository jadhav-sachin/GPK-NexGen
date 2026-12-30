import type { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import type {
  HotspotCitation,
  HotspotPatternType,
  PreventiveRecommendation,
  RootCauseHypothesis,
} from '@nivaran/contracts'
import type { HotspotSourceGrievance } from './types.js'

const aiHypothesisSchema = z.strictObject({
  rootCauseHypotheses: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(200),
        rationale: z.string().trim().min(1).max(1000),
        uncertaintyNote: z.string().trim().min(1).max(1000),
        confidence: z.enum(['LOW', 'MEDIUM']),
      }),
    )
    .min(1)
    .max(4),
  uncertaintySummary: z.string().trim().min(1).max(1000),
  recommendations: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(200),
        inspectionScope: z.string().trim().min(1).max(1000),
        rationale: z.string().trim().min(1).max(1000),
      }),
    )
    .min(1)
    .max(3),
})

const AI_SCHEMA = {
  type: 'object',
  properties: {
    rootCauseHypotheses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          rationale: { type: 'string' },
          uncertaintyNote: { type: 'string' },
          confidence: { type: 'string', enum: ['LOW', 'MEDIUM'] },
        },
        required: ['title', 'rationale', 'uncertaintyNote', 'confidence'],
      },
    },
    uncertaintySummary: { type: 'string' },
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          inspectionScope: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['title', 'inspectionScope', 'rationale'],
      },
    },
  },
  required: ['rootCauseHypotheses', 'uncertaintySummary', 'recommendations'],
}

export type EpisodeCluster = {
  readonly members: HotspotSourceGrievance[]
  readonly startMs: number
  endMs: number
  hasResolvedMember: boolean
}

export function partitionIntoIncidentEpisodes(
  sortedAsc: readonly HotspotSourceGrievance[],
  duplicateWindowDays: number,
): EpisodeCluster[] {
  const windowMs = duplicateWindowDays * 24 * 60 * 60 * 1000
  const episodes: EpisodeCluster[] = []

  for (const g of sortedAsc) {
    const gMs = Date.parse(g.submittedAt)
    const current = episodes[episodes.length - 1]
    if (!current) {
      episodes.push({
        members: [g],
        startMs: gMs,
        endMs: gMs,
        hasResolvedMember: g.status === 'RESOLVED' || g.status === 'CLOSED',
      })
      continue
    }

    const withinWindow = gMs - current.startMs <= windowMs
    const priorClosedBeforeThis = current.members.some(m => {
      if (m.status !== 'RESOLVED' && m.status !== 'CLOSED') return false
      const resMs = Date.parse(m.resolvedAt ?? m.updatedAt)
      return Number.isFinite(resMs) && resMs <= gMs
    })

    if (withinWindow && !priorClosedBeforeThis) {
      current.members.push(g)
      current.endMs = Math.max(current.endMs, gMs)
      if (g.status === 'RESOLVED' || g.status === 'CLOSED') {
        current.hasResolvedMember = true
      }
    } else {
      episodes.push({
        members: [g],
        startMs: gMs,
        endMs: gMs,
        hasResolvedMember: g.status === 'RESOLVED' || g.status === 'CLOSED',
      })
    }
  }
  return episodes
}

export function classifyPattern(episodes: readonly EpisodeCluster[]): {
  readonly patternType: HotspotPatternType
  readonly duplicateClusterCount: number
  readonly recurrenceCount: number
  readonly distinctIncidentCount: number
  readonly spanDays: number
} {
  const duplicateClusterCount = episodes.filter(e => e.members.length > 1).length
  const distinctIncidentCount = episodes.length
  const recurrenceCount = Math.max(0, distinctIncidentCount - 1)
  const firstMs = episodes[0]?.startMs ?? 0
  const lastMs = episodes[episodes.length - 1]?.endMs ?? 0
  const spanDays = Math.round((Math.max(0, lastMs - firstMs) / 86_400_000) * 10) / 10

  let patternType: HotspotPatternType = 'SIMULTANEOUS_DUPLICATE_CLUSTER'
  if (distinctIncidentCount >= 2 && duplicateClusterCount > 0) {
    patternType = 'MIXED'
  } else if (distinctIncidentCount >= 2) {
    patternType = 'RECURRING_HOTSPOT'
  }
  return {
    patternType,
    duplicateClusterCount,
    recurrenceCount,
    distinctIncidentCount,
    spanDays,
  }
}

export async function generateHotspotInsights(params: {
  readonly gemini?: GoogleGenAI | undefined
  readonly geminiModel?: string | undefined
  readonly broadLocation: string
  readonly categoryId: string | null
  readonly patternType: HotspotPatternType
  readonly citations: readonly HotspotCitation[]
  readonly spanDays: number
  readonly distinctIncidentCount: number
}): Promise<{
  readonly provider: 'GEMINI' | 'DETERMINISTIC'
  readonly rootCauseHypotheses: RootCauseHypothesis[]
  readonly uncertaintySummary: string
  readonly recommendationDrafts: Array<{
    readonly title: string
    readonly inspectionScope: string
    readonly rationale: string
  }>
}> {
  if (params.patternType === 'SIMULTANEOUS_DUPLICATE_CLUSTER') {
    return {
      provider: 'DETERMINISTIC',
      rootCauseHypotheses: [
        {
          title: 'Single active incident with multiple citizen reports',
          rationale: `All ${params.citations.length} cited reports occurred within the same short window (${params.spanDays} days) without an intervening post-repair recurrence.`,
          uncertaintyNote:
            'Multiple simultaneous reports do not establish a chronic or recurring infrastructure failure; field inspection of the single active incident is sufficient.',
          confidence: 'LOW',
        },
      ],
      uncertaintySummary:
        'Pattern reflects simultaneous duplicate reporting of one incident rather than post-repair recurrence. No systemic root cause is inferred.',
      recommendationDrafts: [],
    }
  }

  if (params.gemini && params.geminiModel) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10_000)
    try {
      const citationLines = params.citations
        .slice(0, 12)
        .map(c => `- ${c.reference} (${c.submittedAt.slice(0, 10)}, status=${c.status}, location=${c.broadLocation})`)
        .join('\n')
      const response = await params.gemini.models.generateContent({
        model: params.geminiModel,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: [
                  'Analyze a recurring civic grievance hotspot. Never present a suspected cause as proven.',
                  'Always state uncertainty explicitly and use LOW or MEDIUM confidence only.',
                  `Broad location: ${params.broadLocation}`,
                  `Category: ${params.categoryId ?? 'unspecified'}`,
                  `Distinct incidents: ${params.distinctIncidentCount} over ${params.spanDays} days`,
                  `Cited cases:\n${citationLines}`,
                ].join('\n'),
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: AI_SCHEMA,
          maxOutputTokens: 1024,
          temperature: 0.2,
          abortSignal: controller.signal,
        },
      })
      if (response.text) {
        const parsed = aiHypothesisSchema.safeParse(JSON.parse(response.text))
        if (parsed.success) {
          return {
            provider: 'GEMINI',
            rootCauseHypotheses: parsed.data.rootCauseHypotheses,
            uncertaintySummary: parsed.data.uncertaintySummary,
            recommendationDrafts: parsed.data.recommendations,
          }
        }
      }
    } catch {
      // Fall through to deterministic hypotheses
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    provider: 'DETERMINISTIC',
    rootCauseHypotheses: [
      {
        title: 'Possible underlying asset or utility degradation after surface repair',
        rationale: `${params.distinctIncidentCount} distinct incidents were recorded in ${params.broadLocation} across ${params.spanDays} days, including post-repair recurrence.`,
        uncertaintyNote:
          'Suspected cause is not proven from grievance text alone; subsurface or structural inspection is required to confirm whether a shared utility line or drainage issue is responsible.',
        confidence: 'MEDIUM',
      },
      {
        title: 'Possible seasonal or load-driven repeat wear in the same corridor',
        rationale: 'Repeated reports in the same locality over multiple months may reflect recurring traffic, drainage, or material wear.',
        uncertaintyNote:
          'Alternative explanations include separate localized faults along the same road/ward rather than a single root defect.',
        confidence: 'LOW',
      },
    ],
    uncertaintySummary:
      'Root cause hypotheses are preliminary and unverified. Authorized field inspection is required before attributing cause or scheduling capital works.',
    recommendationDrafts: [
      {
        title: `Preventive corridor inspection in ${params.broadLocation}`,
        inspectionScope: `Inspect underlying utility lines, surface drainage, and prior repair joints across ${params.broadLocation} (category ${params.categoryId ?? 'general'}).`,
        rationale: `${params.distinctIncidentCount} separate incidents over ${params.spanDays} days suggest a possible recurring defect beyond a one-off repair.`,
      },
    ],
  }
}

export type RecommendationDraft = {
  readonly recommendation: PreventiveRecommendation
}
