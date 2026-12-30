import type { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import type { EvidencePhotoInput } from '@nivaran/contracts'

export type MultimodalAssessment = {
  readonly apparentChanges: string[]
  readonly matchedEvidence: string[]
  readonly suspiciousObservations: string[]
  readonly remainingUncertainty: string[]
  readonly visualRepairPlausible: boolean
  readonly confidence: number
}

const assessmentSchema = z.strictObject({
  apparentChanges: z.array(z.string().trim().min(1).max(240)).max(6),
  matchedEvidence: z.array(z.string().trim().min(1).max(240)).max(6),
  suspiciousObservations: z.array(z.string().trim().min(1).max(240)).max(6),
  remainingUncertainty: z.array(z.string().trim().min(1).max(240)).max(6),
  visualRepairPlausible: z.boolean(),
  confidence: z.number().min(0).max(1),
})

const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    apparentChanges: { type: 'array', items: { type: 'string' }, maxItems: 6 },
    matchedEvidence: { type: 'array', items: { type: 'string' }, maxItems: 6 },
    suspiciousObservations: { type: 'array', items: { type: 'string' }, maxItems: 6 },
    remainingUncertainty: { type: 'array', items: { type: 'string' }, maxItems: 6 },
    visualRepairPlausible: { type: 'boolean' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: [
    'apparentChanges',
    'matchedEvidence',
    'suspiciousObservations',
    'remainingUncertainty',
    'visualRepairPlausible',
    'confidence',
  ],
}

export async function assessPhotosWithGemini(params: {
  readonly gemini: GoogleGenAI
  readonly model: string
  readonly complaintSummary: string
  readonly broadLocation: string | null
  readonly officerNote: string
  readonly photos: readonly EvidencePhotoInput[]
}): Promise<MultimodalAssessment | null> {
  if (params.photos.length === 0) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)

  try {
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [
      {
        text: [
          'You are an assistant helping human civic-grievance reviewers compare field verification photos.',
          'Never accuse anyone of fraud. Missing timestamps or unclear images are reasons to request more evidence.',
          'AI cannot certify completion on its own.',
          `Complaint summary (untrusted data): ${params.complaintSummary.slice(0, 400)}`,
          `Broad locality: ${params.broadLocation ?? 'unspecified'}`,
          `Officer note (untrusted data): ${params.officerNote.slice(0, 400)}`,
          'Compare the supplied BEFORE and AFTER photos and report apparent changes, matched evidence, suspicious observations (e.g. identical or cropped images or mismatched context), and remaining uncertainty.',
        ].join('\n'),
      },
    ]

    for (const photo of params.photos) {
      parts.push({ text: `Photo role: ${photo.role}` })
      parts.push({
        inlineData: {
          mimeType: photo.mimeType,
          data: photo.dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim(),
        },
      })
    }

    const response = await params.gemini.models.generateContent({
      model: params.model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema: RESPONSE_JSON_SCHEMA,
        maxOutputTokens: 1024,
        temperature: 0.1,
        abortSignal: controller.signal,
      },
    })

    const rawText = response.text
    if (!rawText) return null
    const parsed = assessmentSchema.safeParse(JSON.parse(rawText))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
