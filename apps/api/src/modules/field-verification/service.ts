import { randomUUID } from 'node:crypto'
import type { GoogleGenAI } from '@google/genai'
import {
  fieldVerificationRecord,
  type EvidenceMode,
  type FieldVerificationRecord,
  type ReviewFieldEvidenceInput,
  type StoredEvidencePhoto,
  type SubmitFieldEvidenceInput,
} from '@nivaran/contracts'
import type { HumanCaller } from '../grievances/index.js'
import type { GrievanceService } from '../grievances/index.js'
import type { LivePolicyStore } from '../policy-live/index.js'
import { DomainError, sanitizeAuditSummary } from '../policy/index.js'
import { analyzeImageBase64, hammingSimilarity } from './image-analysis.js'
import { assessPhotosWithGemini } from './multimodal.js'
import type { FieldVerificationStore } from './types.js'

const SIMILARITY_THRESHOLD = 0.88

function assertStaffCaller(caller: HumanCaller): void {
  const role = caller.principal.profile.role
  if (role !== 'officer' && role !== 'admin') {
    throw new DomainError('FORBIDDEN', 'Only authorized staff can manage field verification evidence')
  }
}

function tokenizeLocality(value: string | null | undefined): string[] {
  if (!value) return []
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2)
}

function locationsConflict(grievanceLoc: string | null, suppliedLoc: string | null): boolean {
  const a = new Set(tokenizeLocality(grievanceLoc))
  const b = new Set(tokenizeLocality(suppliedLoc))
  if (a.size === 0 || b.size === 0) return false
  for (const token of a) {
    if (b.has(token)) return false
  }
  return true
}

export function createFieldVerificationService(deps: {
  readonly store: FieldVerificationStore
  readonly grievances: Pick<GrievanceService, 'getGrievanceDetail'>
  readonly policyLive?: Pick<LivePolicyStore, 'getActiveSnapshot'> | undefined
  readonly gemini?: GoogleGenAI | undefined
  readonly geminiModel?: string | undefined
  readonly onRouteToHumanReview?: ((input: {
    readonly grievanceId: string
    readonly expectedVersion: number
    readonly verificationId: string
    readonly verdict: FieldVerificationRecord['verdict']
    readonly requestId: string
    readonly reason: string
    readonly policyVersion: string | null
  }) => Promise<void>) | undefined
  readonly now?: () => Date
}) {
  const { store, grievances, policyLive, gemini, geminiModel, onRouteToHumanReview } = deps
  const now = deps.now ?? (() => new Date())

  async function resolveActiveEvidenceMode(categoryId: string | null): Promise<{
    evidenceMode: EvidenceMode | null
    policyVersion: string | null
  }> {
    if (!policyLive) return { evidenceMode: null, policyVersion: null }
    try {
      const active = await policyLive.getActiveSnapshot()
      if (!active) return { evidenceMode: null, policyVersion: null }
      const cat = categoryId ? active.categories.find(c => c.categoryId === categoryId) : undefined
      return {
        evidenceMode: cat?.evidenceMode ?? null,
        policyVersion: active.versionLabel,
      }
    } catch {
      return { evidenceMode: null, policyVersion: null }
    }
  }

  return {
    async listForGrievance(caller: HumanCaller, grievanceId: string): Promise<FieldVerificationRecord[]> {
      assertStaffCaller(caller)
      // Enforces department & identity-hiding access control
      await grievances.getGrievanceDetail(caller, grievanceId)
      return store.listVerifications(grievanceId, true)
    },

    async submitEvidence(
      caller: HumanCaller,
      grievanceId: string,
      input: SubmitFieldEvidenceInput,
    ): Promise<FieldVerificationRecord> {
      assertStaffCaller(caller)
      const detail = await grievances.getGrievanceDetail(caller, grievanceId)
      if (detail.version !== input.expectedVersion) {
        throw new DomainError('CONFLICT', 'Grievance version mismatch; reload before submitting evidence')
      }

      const existing = await store.findByIdempotency(
        grievanceId,
        caller.principal.profile.userId,
        input.idempotencyKey,
      )
      if (existing) {
        return fieldVerificationRecord.parse(existing)
      }

      const rolesSeen = new Set<string>()
      for (const p of input.photos) {
        if (rolesSeen.has(p.role)) {
          throw new DomainError('VALIDATION', `Duplicate photo role ${p.role} in submission`)
        }
        rolesSeen.add(p.role)
      }

      const { evidenceMode, policyVersion: activePolicyLabel } = await resolveActiveEvidenceMode(
        detail.categoryId,
      )
      const effectivePolicyVersion =
        activePolicyLabel ?? detail.staffEvidence?.policyVersion ?? null

      const recentOtherHashes = await store.listRecentPhotoHashes(grievanceId, 100)
      const matchedEvidence: string[] = []
      const suspiciousObservations: string[] = []
      const apparentChanges: string[] = []
      const remainingUncertainty: string[] = []

      const analyzedPhotos: Array<{
        readonly photoId: string
        readonly input: SubmitFieldEvidenceInput['photos'][number]
        readonly cleanBase64: string
        readonly analysis: ReturnType<typeof analyzeImageBase64>['analysis']
        reuseDetected: boolean
        cropOrSimilarityDetected: boolean
        similarityScore: number | null
        matchedGrievanceId: string | null
      }> = []

      for (const p of input.photos) {
        const cleanBase64 = p.dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
        const { analysis } = analyzeImageBase64(cleanBase64, p.mimeType)
        let reuseDetected = false
        let cropOrSimilarityDetected = false
        let bestSim: number | null = null
        let matchedGrievanceId: string | null = null

        const exactMatches = await store.findPhotosBySha256(analysis.sha256, grievanceId)
        if (exactMatches.length > 0) {
          reuseDetected = true
          matchedGrievanceId = exactMatches[0]!.grievanceId
          suspiciousObservations.push(
            `${p.role} photo matches an exact SHA-256 hash already submitted on grievance ${matchedGrievanceId}.`,
          )
        }

        if (!reuseDetected && !analysis.isUnclear && analysis.dhash) {
          for (const other of recentOtherHashes) {
            if (!other.dhash) continue
            const sim = hammingSimilarity(analysis.dhash, other.dhash)
            const cropSim = analysis.cropDhashes.reduce(
              (max, ch) => Math.max(max, hammingSimilarity(ch, other.dhash!)),
              0,
            )
            const maxSim = Math.max(sim, cropSim)
            if (maxSim >= SIMILARITY_THRESHOLD) {
              cropOrSimilarityDetected = true
              bestSim = Math.max(bestSim ?? 0, maxSim)
              matchedGrievanceId = other.grievanceId
              suspiciousObservations.push(
                `${p.role} photo is visually similar or a cropped copy (similarity ${Math.round(maxSim * 100)}%) of an earlier photo on grievance ${other.grievanceId}.`,
              )
              break
            }
          }
        }

        analyzedPhotos.push({
          photoId: randomUUID(),
          input: p,
          cleanBase64,
          analysis,
          reuseDetected,
          cropOrSimilarityDetected,
          similarityScore: bestSim,
          matchedGrievanceId,
        })
      }

      const beforePhoto = analyzedPhotos.find(p => p.input.role === 'BEFORE')
      const afterPhoto = analyzedPhotos.find(p => p.input.role === 'AFTER')

      // Check intra-submission before/after identity or crop reuse
      if (beforePhoto && afterPhoto) {
        if (beforePhoto.analysis.sha256 === afterPhoto.analysis.sha256) {
          beforePhoto.reuseDetected = true
          afterPhoto.reuseDetected = true
          suspiciousObservations.push(
            'BEFORE and AFTER photos are byte-identical; independent post-repair evidence is required.',
          )
        } else if (
          !beforePhoto.analysis.isUnclear &&
          !afterPhoto.analysis.isUnclear &&
          beforePhoto.analysis.dhash &&
          afterPhoto.analysis.dhash
        ) {
          const pairSim = hammingSimilarity(beforePhoto.analysis.dhash, afterPhoto.analysis.dhash)
          const cropPairSim = Math.max(
            ...beforePhoto.analysis.cropDhashes.map(ch =>
              hammingSimilarity(ch, afterPhoto.analysis.dhash!),
            ),
            ...afterPhoto.analysis.cropDhashes.map(ch =>
              hammingSimilarity(ch, beforePhoto.analysis.dhash!),
            ),
            0,
          )
          const maxPairSim = Math.max(pairSim, cropPairSim)
          if (maxPairSim >= SIMILARITY_THRESHOLD) {
            afterPhoto.cropOrSimilarityDetected = true
            afterPhoto.similarityScore = Math.max(afterPhoto.similarityScore ?? 0, maxPairSim)
            suspiciousObservations.push(
              `BEFORE and AFTER photos appear visually identical or cropped copies (similarity ${Math.round(maxPairSim * 100)}%).`,
            )
          } else {
            apparentChanges.push(
              `Visual structure differs between BEFORE and AFTER photos (similarity ${Math.round(pairSim * 100)}%).`,
            )
          }
        }
      }

      // Location & time consistency checks
      const submittedMs = Date.parse(detail.submittedAt)
      const effectiveObservedAt = input.observedAt ?? afterPhoto?.input.capturedAt ?? afterPhoto?.analysis.exifTimestamp ?? null
      const effectiveLocality = input.localityHint ?? afterPhoto?.input.localityHint ?? beforePhoto?.input.localityHint ?? null

      if (effectiveLocality && detail.location) {
        if (locationsConflict(detail.location, effectiveLocality)) {
          suspiciousObservations.push(
            `Supplied locality "${effectiveLocality}" does not match complaint broad location "${detail.location}".`,
          )
        } else {
          matchedEvidence.push(`Supplied locality "${effectiveLocality}" aligns with complaint location "${detail.location}".`)
        }
      } else if (!effectiveLocality && detail.location) {
        remainingUncertainty.push('No field locality metadata was supplied with the photos; location alignment relies on officer note.')
      }

      for (const ap of analyzedPhotos) {
        const cap = ap.input.capturedAt ?? ap.analysis.exifTimestamp
        if (!cap && !input.observedAt) {
          remainingUncertainty.push(
            `${ap.input.role} photo is missing a capture timestamp; additional timestamped evidence is requested.`,
          )
        } else if (cap && Number.isFinite(submittedMs)) {
          const capMs = Date.parse(cap)
          if (ap.input.role === 'AFTER' && capMs < submittedMs - 5 * 60_000) {
            suspiciousObservations.push(
              `AFTER photo timestamp (${cap}) precedes complaint submission (${detail.submittedAt}).`,
            )
          } else {
            matchedEvidence.push(`${ap.input.role} photo timestamp (${cap}) is consistent with case timeline.`)
          }
        }
        if (ap.analysis.isUnclear) {
          remainingUncertainty.push(
            `${ap.input.role} photo is low-resolution or unclear; please provide a clearer photo for human review.`,
          )
        }
      }

      if (beforePhoto && afterPhoto) {
        const bCap = beforePhoto.input.capturedAt ?? beforePhoto.analysis.exifTimestamp
        const aCap = afterPhoto.input.capturedAt ?? afterPhoto.analysis.exifTimestamp
        if (bCap && aCap && Date.parse(aCap) < Date.parse(bCap)) {
          suspiciousObservations.push(`AFTER photo timestamp (${aCap}) is earlier than BEFORE photo timestamp (${bCap}).`)
        }
      }

      if (evidenceMode === 'before_after' && (!beforePhoto || !afterPhoto)) {
        remainingUncertainty.push(
          'Active policy evidence_mode=before_after requires both BEFORE and AFTER photos.',
        )
      }
      if (input.photos.length === 0 && evidenceMode !== 'officer_note') {
        remainingUncertainty.push('No photos were attached; only officer note was supplied.')
      }

      // Optional Gemini multimodal assessment with graceful deterministic fallback
      let provider: FieldVerificationRecord['provider'] = 'DETERMINISTIC_IMAGE'
      let confidence: number | null = null
      if (gemini && geminiModel && input.photos.length > 0) {
        const aiResult = await assessPhotosWithGemini({
          gemini,
          model: geminiModel,
          complaintSummary: `${detail.summary ?? ''} ${detail.description}`.trim(),
          broadLocation: detail.location,
          officerNote: input.officerNote,
          photos: input.photos,
        })
        if (aiResult) {
          provider = 'HYBRID'
          confidence = aiResult.confidence
          for (const item of aiResult.apparentChanges) {
            if (!apparentChanges.includes(item)) apparentChanges.push(item)
          }
          for (const item of aiResult.matchedEvidence) {
            if (!matchedEvidence.includes(item)) matchedEvidence.push(item)
          }
          for (const item of aiResult.suspiciousObservations) {
            if (!suspiciousObservations.includes(item)) suspiciousObservations.push(item)
          }
          for (const item of aiResult.remainingUncertainty) {
            if (!remainingUncertainty.includes(item)) remainingUncertainty.push(item)
          }
        }
      }

      if (confidence === null) {
        confidence = suspiciousObservations.length > 0 ? 0.25 : remainingUncertainty.length > 0 ? 0.55 : 0.78
      }

      // Always keep AI uncertainty explicit
      remainingUncertainty.push('AI visual assessment cannot certify repair completion on its own; human review applies.')

      const hasSuspicious = suspiciousObservations.length > 0
      const needsMore =
        analyzedPhotos.some(p => p.analysis.isUnclear) ||
        analyzedPhotos.some(p => !p.input.capturedAt && !p.analysis.exifTimestamp && !input.observedAt) ||
        (evidenceMode === 'before_after' && (!beforePhoto || !afterPhoto)) ||
        (input.photos.length === 0 && evidenceMode !== 'officer_note')

      const verdict: FieldVerificationRecord['verdict'] = hasSuspicious
        ? 'DOUBTFUL'
        : needsMore
          ? 'NEEDS_MORE_EVIDENCE'
          : 'PLAUSIBLE_REPAIR'

      const requiresHumanReview = verdict !== 'PLAUSIBLE_REPAIR'
      const nowIso = now().toISOString()

      const storedPhotos: Array<StoredEvidencePhoto & { dataBase64: string }> = analyzedPhotos.map(p => ({
        photoId: p.photoId,
        role: p.input.role,
        mimeType: p.input.mimeType,
        byteSize: p.analysis.byteSize,
        width: p.analysis.width,
        height: p.analysis.height,
        sha256: p.analysis.sha256,
        dhash: p.analysis.dhash,
        capturedAt: p.input.capturedAt ?? p.analysis.exifTimestamp ?? null,
        latitude: p.input.latitude ?? null,
        longitude: p.input.longitude ?? null,
        localityHint: p.input.localityHint ?? null,
        reuseDetected: p.reuseDetected,
        cropOrSimilarityDetected: p.cropOrSimilarityDetected,
        similarityScore: p.similarityScore,
        matchedGrievanceId: p.matchedGrievanceId,
        dataBase64: p.cleanBase64,
      }))

      const record: FieldVerificationRecord = {
        verificationId: randomUUID(),
        grievanceId,
        policyVersion: effectivePolicyVersion,
        evidenceMode,
        verdict,
        confidence,
        provider,
        aiCanCertifyCompletion: false,
        requiresHumanReview,
        reviewStatus: 'PENDING_REVIEW',
        reviewedBy: null,
        reviewReason: null,
        reviewedAt: null,
        matchedEvidence: matchedEvidence.slice(0, 12),
        suspiciousObservations: suspiciousObservations.slice(0, 12),
        apparentChanges: apparentChanges.slice(0, 12),
        remainingUncertainty: remainingUncertainty.slice(0, 12),
        officerNote: input.officerNote,
        observedAt: effectiveObservedAt,
        localityHint: effectiveLocality,
        photos: storedPhotos.map(p => ({
          photoId: p.photoId,
          role: p.role,
          mimeType: p.mimeType,
          byteSize: p.byteSize,
          width: p.width,
          height: p.height,
          sha256: p.sha256,
          dhash: p.dhash,
          capturedAt: p.capturedAt,
          latitude: p.latitude,
          longitude: p.longitude,
          localityHint: p.localityHint,
          reuseDetected: p.reuseDetected,
          cropOrSimilarityDetected: p.cropOrSimilarityDetected,
          similarityScore: p.similarityScore,
          matchedGrievanceId: p.matchedGrievanceId,
        })),
        submittedBy: caller.principal.profile.userId,
        submittedAt: nowIso,
        version: 1,
      }

      const saved = await store.insertVerification({
        record,
        photos: storedPhotos,
        idempotencyKey: input.idempotencyKey,
      })

      if (requiresHumanReview && onRouteToHumanReview) {
        const summary = sanitizeAuditSummary(
          `Field verification ${verdict}: ${suspiciousObservations[0] ?? remainingUncertainty[0] ?? 'Human review required'}`,
        )
        await onRouteToHumanReview({
          grievanceId,
          expectedVersion: detail.version,
          verificationId: saved.verificationId,
          verdict,
          requestId: caller.requestId,
          reason: summary,
          policyVersion: effectivePolicyVersion,
        }).catch(() => {})
      }

      return fieldVerificationRecord.parse(saved)
    },

    async reviewVerification(
      caller: HumanCaller,
      grievanceId: string,
      input: ReviewFieldEvidenceInput,
    ): Promise<FieldVerificationRecord> {
      assertStaffCaller(caller)
      await grievances.getGrievanceDetail(caller, grievanceId)
      const existing = await store.getVerification(input.verificationId)
      if (!existing || existing.grievanceId !== grievanceId) {
        throw new DomainError('NOT_FOUND', 'Field verification record not found')
      }
      const reviewStatus =
        input.decision === 'ACCEPT_EVIDENCE' ? 'ACCEPTED' : 'MORE_EVIDENCE_REQUESTED'
      const updated = await store.updateReviewDecision({
        verificationId: input.verificationId,
        expectedVersion: input.expectedVersion,
        reviewStatus,
        reviewedBy: caller.principal.profile.userId,
        reviewReason: input.reason,
        reviewedAt: now().toISOString(),
      })
      if (updated === 'NOT_FOUND') throw new DomainError('NOT_FOUND', 'Field verification record not found')
      if (updated === 'CONFLICT') throw new DomainError('CONFLICT', 'Field verification version mismatch')
      return fieldVerificationRecord.parse(updated)
    },
  }
}

export type FieldVerificationService = ReturnType<typeof createFieldVerificationService>
