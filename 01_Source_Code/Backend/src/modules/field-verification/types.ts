import type {
  EvidenceMode,
  FieldVerificationRecord,
  FieldVerificationVerdict,
  StoredEvidencePhoto,
} from '@nivaran/contracts'

export type StoredPhotoHashMatch = {
  readonly photoId: string
  readonly grievanceId: string
  readonly sha256: string
  readonly dhash: string | null
  readonly role: 'BEFORE' | 'AFTER'
}

export type InsertFieldVerificationInput = {
  readonly record: FieldVerificationRecord
  readonly photos: readonly (StoredEvidencePhoto & { readonly dataBase64: string })[]
  readonly idempotencyKey: string
}

export interface FieldVerificationStore {
  findByIdempotency(
    grievanceId: string,
    submittedBy: string,
    idempotencyKey: string,
  ): Promise<FieldVerificationRecord | null>
  findPhotosBySha256(sha256: string, excludeGrievanceId?: string): Promise<StoredPhotoHashMatch[]>
  listRecentPhotoHashes(excludeGrievanceId: string, limit: number): Promise<StoredPhotoHashMatch[]>
  insertVerification(input: InsertFieldVerificationInput): Promise<FieldVerificationRecord>
  listVerifications(grievanceId: string, includePreviewData: boolean): Promise<FieldVerificationRecord[]>
  getVerification(verificationId: string): Promise<FieldVerificationRecord | null>
  updateReviewDecision(input: {
    readonly verificationId: string
    readonly expectedVersion: number
    readonly reviewStatus: 'ACCEPTED' | 'MORE_EVIDENCE_REQUESTED'
    readonly reviewedBy: string
    readonly reviewReason: string
    readonly reviewedAt: string
  }): Promise<FieldVerificationRecord | 'CONFLICT' | 'NOT_FOUND'>
}

export type { EvidenceMode, FieldVerificationVerdict }
