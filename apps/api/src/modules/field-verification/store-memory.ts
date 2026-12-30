import { DomainError } from '../policy/index.js'
import type { FieldVerificationRecord, StoredEvidencePhoto } from '@nivaran/contracts'
import type {
  FieldVerificationStore,
  InsertFieldVerificationInput,
  StoredPhotoHashMatch,
} from './types.js'

export function createInMemoryFieldVerificationStore(): FieldVerificationStore {
  const verifications = new Map<string, FieldVerificationRecord>()
  const photoData = new Map<string, string>()
  const idempotency = new Map<string, string>()

  function stripOrAttachPreviews(
    rec: FieldVerificationRecord,
    includePreviewData: boolean,
  ): FieldVerificationRecord {
    return {
      ...rec,
      photos: rec.photos.map(p => ({
        ...p,
        previewDataUrl: includePreviewData ? (photoData.get(p.photoId) ?? null) : null,
      })),
    }
  }

  return {
    async findByIdempotency(grievanceId, submittedBy, idempotencyKey) {
      const key = `${grievanceId}:${submittedBy}:${idempotencyKey}`
      const existingId = idempotency.get(key)
      if (!existingId) return null
      const found = verifications.get(existingId)
      return found ? stripOrAttachPreviews(structuredClone(found), true) : null
    },

    async findPhotosBySha256(sha256, excludeGrievanceId) {
      const out: StoredPhotoHashMatch[] = []
      for (const rec of verifications.values()) {
        if (excludeGrievanceId && rec.grievanceId === excludeGrievanceId) continue
        for (const p of rec.photos) {
          if (p.sha256 === sha256) {
            out.push({
              photoId: p.photoId,
              grievanceId: rec.grievanceId,
              sha256: p.sha256,
              dhash: p.dhash,
              role: p.role,
            })
          }
        }
      }
      return out
    },

    async listRecentPhotoHashes(excludeGrievanceId, limit) {
      const out: StoredPhotoHashMatch[] = []
      const sorted = [...verifications.values()].sort((a, b) =>
        b.submittedAt.localeCompare(a.submittedAt),
      )
      for (const rec of sorted) {
        if (rec.grievanceId === excludeGrievanceId) continue
        for (const p of rec.photos) {
          out.push({
            photoId: p.photoId,
            grievanceId: rec.grievanceId,
            sha256: p.sha256,
            dhash: p.dhash,
            role: p.role,
          })
          if (out.length >= limit) return out
        }
      }
      return out
    },

    async insertVerification({ record, photos, idempotencyKey }: InsertFieldVerificationInput) {
      const key = `${record.grievanceId}:${record.submittedBy}:${idempotencyKey}`
      if (idempotency.has(key)) {
        throw new DomainError('CONFLICT', 'Duplicate field evidence submission')
      }
      const storedPhotos: StoredEvidencePhoto[] = photos.map(p => {
        const { dataBase64, ...meta } = p
        const dataUrl = dataBase64.startsWith('data:')
          ? dataBase64
          : `data:${p.mimeType};base64,${dataBase64}`
        photoData.set(p.photoId, dataUrl)
        return { ...meta, previewDataUrl: dataUrl }
      })
      const stored: FieldVerificationRecord = {
        ...structuredClone(record),
        photos: storedPhotos,
      }
      verifications.set(record.verificationId, stored)
      idempotency.set(key, record.verificationId)
      return structuredClone(stored)
    },

    async listVerifications(grievanceId, includePreviewData) {
      return [...verifications.values()]
        .filter(v => v.grievanceId === grievanceId)
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
        .map(v => stripOrAttachPreviews(structuredClone(v), includePreviewData))
    },

    async getVerification(verificationId) {
      const found = verifications.get(verificationId)
      return found ? stripOrAttachPreviews(structuredClone(found), true) : null
    },

    async updateReviewDecision({
      verificationId,
      expectedVersion,
      reviewStatus,
      reviewedBy,
      reviewReason,
      reviewedAt,
    }) {
      const found = verifications.get(verificationId)
      if (!found) return 'NOT_FOUND'
      if (found.version !== expectedVersion) return 'CONFLICT'
      const updated: FieldVerificationRecord = {
        ...found,
        reviewStatus,
        reviewedBy,
        reviewReason,
        reviewedAt,
        requiresHumanReview: reviewStatus === 'MORE_EVIDENCE_REQUESTED',
        version: found.version + 1,
      }
      verifications.set(verificationId, updated)
      return stripOrAttachPreviews(structuredClone(updated), true)
    },
  }
}
