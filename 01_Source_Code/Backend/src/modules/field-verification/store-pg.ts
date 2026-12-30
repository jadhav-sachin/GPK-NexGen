import type { Pool } from 'pg'
import type { FieldVerificationRecord, StoredEvidencePhoto } from '@nivaran/contracts'
import type {
  FieldVerificationStore,
  InsertFieldVerificationInput,
} from './types.js'

type VerificationRow = {
  verification_id: string
  grievance_id: string
  policy_version: string | null
  evidence_mode: FieldVerificationRecord['evidenceMode']
  verdict: FieldVerificationRecord['verdict']
  confidence: number | null
  provider: FieldVerificationRecord['provider']
  ai_can_certify_completion: false
  requires_human_review: boolean
  review_status: FieldVerificationRecord['reviewStatus']
  reviewed_by: string | null
  review_reason: string | null
  reviewed_at: Date | string | null
  matched_evidence: string[]
  suspicious_observations: string[]
  apparent_changes: string[]
  remaining_uncertainty: string[]
  officer_note: string
  observed_at: Date | string | null
  locality_hint: string | null
  submitted_by: string
  submitted_at: Date | string
  version: number
}

type PhotoRow = {
  photo_id: string
  verification_id: string
  grievance_id: string
  role: 'BEFORE' | 'AFTER'
  mime_type: StoredEvidencePhoto['mimeType']
  byte_size: number
  width: number | null
  height: number | null
  sha256: string
  dhash: string | null
  captured_at: Date | string | null
  latitude: number | null
  longitude: number | null
  locality_hint: string | null
  reuse_detected: boolean
  crop_or_similarity_detected: boolean
  similarity_score: number | null
  matched_grievance_id: string | null
  data_base64: string
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function mapPhoto(row: PhotoRow, includePreviewData: boolean): StoredEvidencePhoto {
  const dataUrl = row.data_base64.startsWith('data:')
    ? row.data_base64
    : `data:${row.mime_type};base64,${row.data_base64}`
  return {
    photoId: row.photo_id,
    role: row.role,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    width: row.width,
    height: row.height,
    sha256: row.sha256,
    dhash: row.dhash,
    capturedAt: row.captured_at ? toIso(row.captured_at) : null,
    latitude: row.latitude,
    longitude: row.longitude,
    localityHint: row.locality_hint,
    reuseDetected: row.reuse_detected,
    cropOrSimilarityDetected: row.crop_or_similarity_detected,
    similarityScore: row.similarity_score,
    matchedGrievanceId: row.matched_grievance_id,
    previewDataUrl: includePreviewData ? dataUrl : null,
  }
}

function mapVerification(
  row: VerificationRow,
  photos: StoredEvidencePhoto[],
): FieldVerificationRecord {
  return {
    verificationId: row.verification_id,
    grievanceId: row.grievance_id,
    policyVersion: row.policy_version,
    evidenceMode: row.evidence_mode,
    verdict: row.verdict,
    confidence: row.confidence,
    provider: row.provider,
    aiCanCertifyCompletion: false,
    requiresHumanReview: row.requires_human_review,
    reviewStatus: row.review_status,
    reviewedBy: row.reviewed_by,
    reviewReason: row.review_reason,
    reviewedAt: row.reviewed_at ? toIso(row.reviewed_at) : null,
    matchedEvidence: Array.isArray(row.matched_evidence) ? row.matched_evidence : [],
    suspiciousObservations: Array.isArray(row.suspicious_observations) ? row.suspicious_observations : [],
    apparentChanges: Array.isArray(row.apparent_changes) ? row.apparent_changes : [],
    remainingUncertainty: Array.isArray(row.remaining_uncertainty) ? row.remaining_uncertainty : [],
    officerNote: row.officer_note,
    observedAt: row.observed_at ? toIso(row.observed_at) : null,
    localityHint: row.locality_hint,
    photos,
    submittedBy: row.submitted_by,
    submittedAt: toIso(row.submitted_at),
    version: row.version,
  }
}

export function createPgFieldVerificationStore(pool: Pool): FieldVerificationStore {
  return {
    async findByIdempotency(grievanceId, submittedBy, idempotencyKey) {
      const res = await pool.query<VerificationRow>(
        `SELECT * FROM public.field_verifications
         WHERE grievance_id = $1 AND submitted_by = $2 AND idempotency_key = $3
         LIMIT 1`,
        [grievanceId, submittedBy, idempotencyKey],
      )
      const row = res.rows[0]
      if (!row) return null
      const photos = await pool.query<PhotoRow>(
        `SELECT * FROM public.field_evidence_photos
         WHERE verification_id = $1 ORDER BY role ASC`,
        [row.verification_id],
      )
      return mapVerification(row, photos.rows.map(p => mapPhoto(p, true)))
    },

    async findPhotosBySha256(sha256, excludeGrievanceId) {
      const res = await pool.query<{
        photo_id: string
        grievance_id: string
        sha256: string
        dhash: string | null
        role: 'BEFORE' | 'AFTER'
      }>(
        `SELECT photo_id, grievance_id, sha256, dhash, role
         FROM public.field_evidence_photos
         WHERE sha256 = $1
           AND ($2::uuid IS NULL OR grievance_id <> $2::uuid)
         LIMIT 10`,
        [sha256, excludeGrievanceId ?? null],
      )
      return res.rows.map(r => ({
        photoId: r.photo_id,
        grievanceId: r.grievance_id,
        sha256: r.sha256,
        dhash: r.dhash,
        role: r.role,
      }))
    },

    async listRecentPhotoHashes(excludeGrievanceId, limit) {
      const res = await pool.query<{
        photo_id: string
        grievance_id: string
        sha256: string
        dhash: string | null
        role: 'BEFORE' | 'AFTER'
      }>(
        `SELECT photo_id, grievance_id, sha256, dhash, role
         FROM public.field_evidence_photos
         WHERE grievance_id <> $1 AND dhash IS NOT NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [excludeGrievanceId, limit],
      )
      return res.rows.map(r => ({
        photoId: r.photo_id,
        grievanceId: r.grievance_id,
        sha256: r.sha256,
        dhash: r.dhash,
        role: r.role,
      }))
    },

    async insertVerification({ record, photos, idempotencyKey }: InsertFieldVerificationInput) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(
          `INSERT INTO public.field_verifications (
             verification_id, grievance_id, policy_version, evidence_mode,
             verdict, confidence, provider, ai_can_certify_completion,
             requires_human_review, review_status, reviewed_by, review_reason, reviewed_at,
             matched_evidence, suspicious_observations, apparent_changes, remaining_uncertainty,
             officer_note, observed_at, locality_hint, submitted_by, submitted_at, idempotency_key, version
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,false,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,
             $17,$18,$19,$20,$21,$22,$23
           )`,
          [
            record.verificationId,
            record.grievanceId,
            record.policyVersion,
            record.evidenceMode,
            record.verdict,
            record.confidence,
            record.provider,
            record.requiresHumanReview,
            record.reviewStatus,
            record.reviewedBy,
            record.reviewReason,
            record.reviewedAt,
            JSON.stringify(record.matchedEvidence),
            JSON.stringify(record.suspiciousObservations),
            JSON.stringify(record.apparentChanges),
            JSON.stringify(record.remainingUncertainty),
            record.officerNote,
            record.observedAt,
            record.localityHint,
            record.submittedBy,
            record.submittedAt,
            idempotencyKey,
            record.version,
          ],
        )

        const storedPhotos: StoredEvidencePhoto[] = []
        for (const p of photos) {
          const cleanBase64 = p.dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
          await client.query(
            `INSERT INTO public.field_evidence_photos (
               photo_id, verification_id, grievance_id, role, mime_type, byte_size,
               width, height, sha256, dhash, captured_at, latitude, longitude, locality_hint,
               reuse_detected, crop_or_similarity_detected, similarity_score, matched_grievance_id, data_base64
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19
             )`,
            [
              p.photoId,
              record.verificationId,
              record.grievanceId,
              p.role,
              p.mimeType,
              p.byteSize,
              p.width,
              p.height,
              p.sha256,
              p.dhash,
              p.capturedAt,
              p.latitude,
              p.longitude,
              p.localityHint,
              p.reuseDetected,
              p.cropOrSimilarityDetected,
              p.similarityScore,
              p.matchedGrievanceId,
              cleanBase64,
            ],
          )
          storedPhotos.push({
            ...p,
            previewDataUrl: `data:${p.mimeType};base64,${cleanBase64}`,
          })
        }
        await client.query('COMMIT')
        return { ...record, photos: storedPhotos }
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    },

    async listVerifications(grievanceId, includePreviewData) {
      const res = await pool.query<VerificationRow>(
        `SELECT * FROM public.field_verifications
         WHERE grievance_id = $1
         ORDER BY submitted_at DESC`,
        [grievanceId],
      )
      if (res.rows.length === 0) return []
      const ids = res.rows.map(r => r.verification_id)
      const photosRes = await pool.query<PhotoRow>(
        `SELECT * FROM public.field_evidence_photos
         WHERE verification_id = ANY($1::uuid[])
         ORDER BY role ASC`,
        [ids],
      )
      const byVer = new Map<string, StoredEvidencePhoto[]>()
      for (const p of photosRes.rows) {
        const list = byVer.get(p.verification_id) ?? []
        list.push(mapPhoto(p, includePreviewData))
        byVer.set(p.verification_id, list)
      }
      return res.rows.map(r => mapVerification(r, byVer.get(r.verification_id) ?? []))
    },

    async getVerification(verificationId) {
      const res = await pool.query<VerificationRow>(
        `SELECT * FROM public.field_verifications WHERE verification_id = $1`,
        [verificationId],
      )
      const row = res.rows[0]
      if (!row) return null
      const photos = await pool.query<PhotoRow>(
        `SELECT * FROM public.field_evidence_photos WHERE verification_id = $1 ORDER BY role ASC`,
        [verificationId],
      )
      return mapVerification(row, photos.rows.map(p => mapPhoto(p, true)))
    },

    async updateReviewDecision({
      verificationId,
      expectedVersion,
      reviewStatus,
      reviewedBy,
      reviewReason,
      reviewedAt,
    }) {
      const res = await pool.query<VerificationRow>(
        `UPDATE public.field_verifications
         SET review_status = $1,
             reviewed_by = $2,
             review_reason = $3,
             reviewed_at = $4,
             requires_human_review = ($1 = 'MORE_EVIDENCE_REQUESTED'),
             version = version + 1
         WHERE verification_id = $5 AND version = $6
         RETURNING *`,
        [reviewStatus, reviewedBy, reviewReason, reviewedAt, verificationId, expectedVersion],
      )
      const row = res.rows[0]
      if (!row) {
        const exists = await pool.query('SELECT 1 FROM public.field_verifications WHERE verification_id = $1', [
          verificationId,
        ])
        return exists.rowCount ? 'CONFLICT' : 'NOT_FOUND'
      }
      const photos = await pool.query<PhotoRow>(
        `SELECT * FROM public.field_evidence_photos WHERE verification_id = $1 ORDER BY role ASC`,
        [verificationId],
      )
      return mapVerification(row, photos.rows.map(p => mapPhoto(p, true)))
    },
  }
}
