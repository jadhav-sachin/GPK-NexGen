import { z } from 'zod'
import { id, mutation, sourceId, text, timestamp, version } from './common.js'
import { evidenceMode } from './policy-live.js'

export const evidencePhotoRole = z.enum(['BEFORE', 'AFTER'])
export const allowedEvidenceMimeType = z.enum(['image/jpeg', 'image/png', 'image/webp'])

export const evidencePhotoInput = z.strictObject({
  role: evidencePhotoRole,
  mimeType: allowedEvidenceMimeType,
  // 2 MiB binary -> ~2.79 MiB base64
  dataBase64: z.string().min(16).max(2_900_000),
  capturedAt: timestamp.nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  localityHint: z.string().trim().min(1).max(240).nullable().optional(),
  filename: z.string().trim().min(1).max(160).nullable().optional(),
})

export const submitFieldEvidenceInput = mutation.extend({
  officerNote: text,
  observedAt: timestamp.nullable().optional(),
  localityHint: z.string().trim().min(1).max(240).nullable().optional(),
  photos: z.array(evidencePhotoInput).max(2),
})

export const fieldVerificationVerdict = z.enum([
  'PLAUSIBLE_REPAIR',
  'NEEDS_MORE_EVIDENCE',
  'DOUBTFUL',
])

export const fieldVerificationProvider = z.enum([
  'GEMINI_MULTIMODAL',
  'DETERMINISTIC_IMAGE',
  'HYBRID',
])

export const storedEvidencePhoto = z.strictObject({
  photoId: id,
  role: evidencePhotoRole,
  mimeType: allowedEvidenceMimeType,
  byteSize: z.int().positive(),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dhash: z.string().regex(/^[0-9a-f]{16}$/).nullable(),
  capturedAt: timestamp.nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  localityHint: z.string().max(240).nullable(),
  reuseDetected: z.boolean(),
  cropOrSimilarityDetected: z.boolean(),
  similarityScore: z.number().min(0).max(1).nullable(),
  matchedGrievanceId: id.nullable(),
  previewDataUrl: z.string().max(3_000_000).nullable().optional(),
})

export const fieldVerificationReviewStatus = z.enum([
  'PENDING_REVIEW',
  'ACCEPTED',
  'MORE_EVIDENCE_REQUESTED',
])

export const fieldVerificationRecord = z.strictObject({
  verificationId: id,
  grievanceId: id,
  policyVersion: sourceId.nullable(),
  evidenceMode: evidenceMode.nullable(),
  verdict: fieldVerificationVerdict,
  confidence: z.number().min(0).max(1).nullable(),
  provider: fieldVerificationProvider,
  aiCanCertifyCompletion: z.literal(false),
  requiresHumanReview: z.boolean(),
  reviewStatus: fieldVerificationReviewStatus,
  reviewedBy: id.nullable(),
  reviewReason: text.nullable(),
  reviewedAt: timestamp.nullable(),
  matchedEvidence: z.array(text).max(12),
  suspiciousObservations: z.array(text).max(12),
  apparentChanges: z.array(text).max(12),
  remainingUncertainty: z.array(text).max(12),
  officerNote: text,
  observedAt: timestamp.nullable(),
  localityHint: z.string().max(240).nullable(),
  photos: z.array(storedEvidencePhoto).max(2),
  submittedBy: id,
  submittedAt: timestamp,
  version,
})

export const reviewFieldEvidenceInput = mutation.extend({
  verificationId: id,
  decision: z.enum(['ACCEPT_EVIDENCE', 'REQUEST_MORE_EVIDENCE']),
  reason: text,
})

export type EvidencePhotoInput = z.infer<typeof evidencePhotoInput>
export type SubmitFieldEvidenceInput = z.infer<typeof submitFieldEvidenceInput>
export type FieldVerificationVerdict = z.infer<typeof fieldVerificationVerdict>
export type StoredEvidencePhoto = z.infer<typeof storedEvidencePhoto>
export type FieldVerificationRecord = z.infer<typeof fieldVerificationRecord>
export type ReviewFieldEvidenceInput = z.infer<typeof reviewFieldEvidenceInput>
