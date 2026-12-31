import { randomUUID } from 'node:crypto'
import { incident as incidentSchema, type Incident } from '@nivaran/contracts'
import { AI_SYSTEM_ACTOR, canAccessGrievance, type TrustedPrincipal } from '../auth/index.js'
import type { HumanCaller } from '../grievances/index.js'
import {
  hashEmbeddingContent,
  validateEmbeddingVector,
  type EmbeddingProvider,
} from '../history/index.js'
import {
  DomainError,
  decodeTimeCursor,
  encodeTimeCursor,
  hashRequestPayload,
  sanitizeAuditSummary,
} from '../policy/index.js'
import {
  DEFAULT_GRIEVANCE_EMBEDDING_VERSION,
  buildGrievanceEmbeddingText,
  evaluateCandidatePair,
  normalizeBroadLocation,
  resolveIncidentThresholds,
} from './detector.js'
import type {
  CandidateProposalSummary,
  IncidentStore,
  IncidentThresholds,
  NonMatchReason,
  OperationalGrievance,
  StoredIncidentMember,
  StoredIncidentWithMembers,
} from './types.js'

const MAX_LIST_LIMIT = 100

function mapMemberDto(member: StoredIncidentMember) {
  return {
    grievanceId: member.grievanceId,
    state: member.state,
    reference: member.reference,
    departmentId: member.departmentId,
    grievanceStatus: member.grievanceStatus,
    submittedAt: member.submittedAt,
    relation: member.relation,
    score: member.score,
    evidence: member.evidence,
    reviewerId: member.reviewerId,
    decisionReason: member.decisionReason,
    reviewedAt: member.reviewedAt,
  }
}

export function toIncidentDto(record: StoredIncidentWithMembers): Incident {
  return incidentSchema.parse({
    incidentId: record.incidentId,
    version: record.version,
    kind: record.kind,
    status: record.status,
    categoryId: record.categoryId,
    departmentId: record.departmentId,
    broadLocation: record.displayLocation,
    evidenceSummary: record.evidenceSummary,
    windowDays: record.windowDays,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    members: record.members.map(mapMemberDto),
  })
}

function canAccessIncident(principal: TrustedPrincipal, record: StoredIncidentWithMembers): boolean {
  if (!principal.profile.active) return false
  if (principal.profile.role === 'admin') return true
  if (principal.profile.role !== 'officer') return false
  if (record.members.length === 0) return false
  // Require access to EVERY member so a department officer cannot infer cross-department grievances.
  return record.members.every(member =>
    canAccessGrievance(principal, {
      citizenId: member.citizenId,
      departmentId: member.departmentId,
      identityHiding: member.identityHiding,
    }),
  )
}

function assertStaffCaller(caller: HumanCaller): void {
  const role = caller.principal.profile.role
  if (role !== 'officer' && role !== 'admin') {
    throw new DomainError('FORBIDDEN', 'Only authorized staff can access incident groups')
  }
}

function summarizeIncident(kind: StoredIncidentWithMembers['kind'], location: string, windowDays: number): string {
  return kind === 'DUPLICATE_CLUSTER'
    ? `Candidate duplicate reports in ${location} within ${windowDays}d window. Individual grievance IDs and timelines preserved pending human review.`
    : `Distinct recurring reports in ${location} within ${windowDays}d window. Individual grievance IDs and timelines preserved pending human review.`
}

function computeIncidentStatus(
  members: readonly StoredIncidentMember[],
  updatedGrievanceId: string,
  updatedState: 'CONFIRMED' | 'REJECTED',
): StoredIncidentWithMembers['status'] {
  const states = members.map(m => (m.grievanceId === updatedGrievanceId ? updatedState : m.state))
  if (states.some(s => s === 'CONFIRMED')) return 'CONFIRMED'
  if (states.some(s => s === 'CANDIDATE')) return 'CANDIDATE'
  return 'REJECTED'
}

export function createIncidentService(deps: {
  readonly store: IncidentStore
  readonly embedder?: EmbeddingProvider | undefined
  readonly thresholds?: Partial<IncidentThresholds>
  readonly embeddingVersion?: string
  readonly now?: () => Date
}) {
  const { store, embedder } = deps
  const baseThresholds = resolveIncidentThresholds(deps.thresholds)
  const embeddingVersion = deps.embeddingVersion ?? DEFAULT_GRIEVANCE_EMBEDDING_VERSION
  const now = deps.now ?? (() => new Date())

  async function ensureEmbedding(grievance: OperationalGrievance): Promise<OperationalGrievance> {
    if (!embedder || grievance.embedding) return grievance
    const docText = buildGrievanceEmbeddingText(grievance)
    try {
      const vectors = await embedder.embedTexts([docText], 'RETRIEVAL_DOCUMENT')
      const validated = validateEmbeddingVector(vectors[0], embedder.dimensions)
      const contentHash = hashEmbeddingContent(docText, embeddingVersion)
      await store.upsertGrievanceEmbedding({
        grievanceId: grievance.grievanceId,
        model: embedder.model,
        dimensions: embedder.dimensions,
        embeddingVersion,
        contentHash,
        embedding: validated,
        indexedAt: now().toISOString(),
      })
      return {
        ...grievance,
        embedding: {
          model: embedder.model,
          dimensions: embedder.dimensions,
          values: validated,
        },
      }
    } catch {
      // Degrade honestly to KEYWORD fallback when embedding provider is unavailable or dimension-mismatched.
      return grievance
    }
  }

  return {
    getThresholds(): IncidentThresholds {
      return { ...baseThresholds }
    },

    async indexGrievanceEmbedding(grievanceId: string): Promise<boolean> {
      if (!embedder) return false
      const grievance = await store.getOperationalGrievance(grievanceId, embedder.model)
      if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
      const withEmbedding = await ensureEmbedding(grievance)
      return Boolean(withEmbedding.embedding)
    },

    async detectCandidatesForGrievance(
      grievanceId: string,
      options?: {
        readonly requestId?: string
        readonly runId?: string | null
        readonly thresholds?: Partial<IncidentThresholds>
      },
    ): Promise<CandidateProposalSummary> {
      const thresholds = options?.thresholds
        ? resolveIncidentThresholds({ ...baseThresholds, ...options.thresholds })
        : baseThresholds
      const requestId = options?.requestId ?? randomUUID()
      const runId = options?.runId ?? null

      const model = embedder?.model
      const loadedSource = await store.getOperationalGrievance(grievanceId, model)
      if (!loadedSource) {
        throw new DomainError('NOT_FOUND', 'Grievance not found')
      }

      // Sensitive or identity-protected grievances must never be automatically grouped.
      if (loadedSource.sensitive || loadedSource.identityHiding) {
        return {
          grievanceId,
          skippedReason: 'SENSITIVE_PROTECTED',
          evaluatedCount: 0,
          rejectedSkippedCount: 0,
          proposedIncidents: [],
          rejectedCandidates: [],
        }
      }

      // Missing location must never be silently grouped or merged.
      if (!normalizeBroadLocation(loadedSource.broadLocation)) {
        return {
          grievanceId,
          skippedReason: 'MISSING_LOCATION',
          evaluatedCount: 0,
          rejectedSkippedCount: 0,
          proposedIncidents: [],
          rejectedCandidates: [],
        }
      }

      const source = await ensureEmbedding(loadedSource)
      const sourceMs = Date.parse(source.submittedAt)
      const windowMs = thresholds.recurrenceWindowDays * 24 * 60 * 60 * 1000
      const sinceIso = new Date(sourceMs - windowMs).toISOString()
      const untilIso = new Date(sourceMs + windowMs).toISOString()

      const peers = await store.listPeerGrievances({
        excludeGrievanceId: source.grievanceId,
        sinceIso,
        untilIso,
        categoryId: thresholds.requireCompatibleCategory ? source.categoryId : null,
        model,
        limit: thresholds.maxCandidatesPerGrievance,
      })

      const matchedPairs: Array<{
        readonly peer: OperationalGrievance
        readonly evaluation: Extract<ReturnType<typeof evaluateCandidatePair>, { matched: true }>
      }> = []
      const rejectedCandidates: Array<{
        readonly grievanceId: string
        readonly reason: NonMatchReason
        readonly evidence: ReturnType<typeof evaluateCandidatePair>['evidence']
      }> = []

      for (const peer of peers) {
        let evalPeer = peer
        if (embedder && !evalPeer.embedding) {
          const precheck = evaluateCandidatePair(source, evalPeer, thresholds)
          const eligibleForEmbedding =
            !precheck.evidence.missingLocation &&
            precheck.evidence.locationMatch &&
            (!thresholds.requireCompatibleCategory || precheck.evidence.categoryCompatible) &&
            precheck.evidence.withinRecurrenceWindow
          if (eligibleForEmbedding) {
            evalPeer = await ensureEmbedding(evalPeer)
          }
        }
        const evaluation = evaluateCandidatePair(source, evalPeer, thresholds)
        if (!evaluation.matched) {
          rejectedCandidates.push({
            grievanceId: evalPeer.grievanceId,
            reason: evaluation.reason,
            evidence: evaluation.evidence,
          })
          continue
        }
        matchedPairs.push({ peer: evalPeer, evaluation })
      }

      // Sort strongest similarity first for deterministic incident anchoring.
      matchedPairs.sort((a, b) => {
        if (b.evaluation.score !== a.evaluation.score) return b.evaluation.score - a.evaluation.score
        return a.peer.grievanceId.localeCompare(b.peer.grievanceId)
      })

      let rejectedSkippedCount = 0
      const proposedIds = new Set<string>()
      const proposedIncidents: Incident[] = []

      for (const { peer, evaluation } of matchedPairs) {
        const at = now().toISOString()
        const windowDays =
          evaluation.incidentKind === 'DUPLICATE_CLUSTER'
            ? thresholds.duplicateWindowDays
            : thresholds.recurrenceWindowDays

        const outcome = await store.withTransaction(async tx => {
          // Never re-propose a pair previously rejected by an authorized human.
          const previouslyRejected = await tx.hasRejectedPair(source.grievanceId, peer.grievanceId)
          if (previouslyRejected) {
            return { kind: 'SKIP_REJECTED' as const }
          }

          const existing = await tx.findMatchingIncidentForUpdate({
            categoryId: source.categoryId,
            broadLocation: evaluation.normalizedLocation,
            kind: evaluation.incidentKind,
          })

          if (existing) {
            const memberIds = new Set(existing.members.map(m => m.grievanceId))
            const hasSource = memberIds.has(source.grievanceId)
            const hasPeer = memberIds.has(peer.grievanceId)
            if (hasSource && hasPeer) {
              return { kind: 'SKIP_EXISTING' as const }
            }
            if (!hasSource) {
              await tx.insertMember({
                incidentId: existing.incidentId,
                grievanceId: source.grievanceId,
                state: 'CANDIDATE',
                relation: evaluation.relation,
                score: evaluation.score,
                evidence: evaluation.evidence,
                at,
              })
            }
            if (!hasPeer) {
              await tx.insertMember({
                incidentId: existing.incidentId,
                grievanceId: peer.grievanceId,
                state: 'CANDIDATE',
                relation: evaluation.relation,
                score: evaluation.score,
                evidence: {
                  ...evaluation.evidence,
                  comparedToGrievanceId: source.grievanceId,
                },
                at,
              })
            }
            await tx.updateIncidentVersioned(existing.incidentId, existing.version, {
              updatedAt: at,
              windowDays,
            })
            await tx.insertAuditLog({
              eventId: randomUUID(),
              requestId,
              runId,
              targetId: existing.incidentId,
              actor: 'AI_SYSTEM',
              actorId: AI_SYSTEM_ACTOR.actorId,
              action: 'incident.candidate.propose',
              model: evaluation.evidence.retrievalMode === 'VECTOR' ? (embedder?.model ?? null) : null,
              tool: 'find_duplicate_candidates',
              confidence: Math.max(0, Math.min(1, evaluation.score)),
              policyVersion: null,
              reason: null,
              decisionSummary: sanitizeAuditSummary(
                `Added ${evaluation.relation} candidate to incident ${existing.incidentId} (${evaluation.evidence.retrievalMode} score ${evaluation.score})`,
              ),
              outcome: 'REVIEW',
              at,
            })
            const refreshed = await tx.getIncidentForUpdate(existing.incidentId)
            return refreshed ? { kind: 'PROPOSED' as const, incident: refreshed } : { kind: 'SKIP_EXISTING' as const }
          }

          const incidentId = randomUUID()
          const summary = summarizeIncident(evaluation.incidentKind, evaluation.displayLocation, windowDays)
          await tx.insertIncident({
            incidentId,
            kind: evaluation.incidentKind,
            status: 'CANDIDATE',
            categoryId: source.categoryId,
            departmentId: source.departmentId ?? peer.departmentId,
            broadLocation: evaluation.normalizedLocation,
            displayLocation: evaluation.displayLocation,
            evidenceSummary: summary,
            windowDays,
            version: 1,
            createdAt: at,
            updatedAt: at,
          })
          await tx.insertMember({
            incidentId,
            grievanceId: peer.grievanceId,
            state: 'CANDIDATE',
            relation: evaluation.relation,
            score: evaluation.score,
            evidence: {
              ...evaluation.evidence,
              comparedToGrievanceId: source.grievanceId,
            },
            at,
          })
          await tx.insertMember({
            incidentId,
            grievanceId: source.grievanceId,
            state: 'CANDIDATE',
            relation: evaluation.relation,
            score: evaluation.score,
            evidence: evaluation.evidence,
            at,
          })
          await tx.insertAuditLog({
            eventId: randomUUID(),
            requestId,
            runId,
            targetId: incidentId,
            actor: 'AI_SYSTEM',
            actorId: AI_SYSTEM_ACTOR.actorId,
            action: 'incident.candidate.propose',
            model: evaluation.evidence.retrievalMode === 'VECTOR' ? (embedder?.model ?? null) : null,
            tool: 'find_duplicate_candidates',
            confidence: Math.max(0, Math.min(1, evaluation.score)),
            policyVersion: null,
            reason: null,
            decisionSummary: sanitizeAuditSummary(
              `Proposed ${evaluation.incidentKind} with 2 candidates (${evaluation.evidence.retrievalMode} score ${evaluation.score})`,
            ),
            outcome: 'REVIEW',
            at,
          })
          const created = await tx.getIncidentForUpdate(incidentId)
          return created ? { kind: 'PROPOSED' as const, incident: created } : { kind: 'SKIP_EXISTING' as const }
        })

        if (outcome.kind === 'SKIP_REJECTED') {
          rejectedSkippedCount++
        } else if (outcome.kind === 'PROPOSED' && !proposedIds.has(outcome.incident.incidentId)) {
          proposedIds.add(outcome.incident.incidentId)
          proposedIncidents.push(toIncidentDto(outcome.incident))
        }
      }

      return {
        grievanceId,
        skippedReason: null,
        evaluatedCount: peers.length,
        rejectedSkippedCount,
        proposedIncidents,
        rejectedCandidates,
      }
    },

    async listIncidents(
      caller: HumanCaller,
      input: { readonly cursor?: string | undefined; readonly limit: number },
    ): Promise<{ readonly items: Incident[]; readonly nextCursor: string | null }> {
      assertStaffCaller(caller)
      const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.floor(input.limit)))
      const decoded = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !decoded) {
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }

      if (caller.principal.profile.role === 'admin') {
        const page = await store.listIncidents({ cursor: decoded, limit })
        return {
          items: page.items.map(toIncidentDto),
          nextCursor: page.nextCursor,
        }
      }

      // Filter strictly in-order for single-department / central-review officers without leaking cross-dept incidents.
      const collected: StoredIncidentWithMembers[] = []
      let scanCursor = decoded
      let moreAvailable = true
      let lastScanned: StoredIncidentWithMembers | null = null

      while (collected.length < limit && moreAvailable) {
        const batch = await store.listIncidents({ cursor: scanCursor, limit: Math.min(MAX_LIST_LIMIT, limit * 2) })
        if (batch.items.length === 0) {
          moreAvailable = false
          break
        }
        for (const item of batch.items) {
          lastScanned = item
          if (canAccessIncident(caller.principal, item)) {
            collected.push(item)
            if (collected.length >= limit) break
          }
        }
        if (collected.length >= limit) {
          // Determine whether another row exists after the last emitted row.
          moreAvailable =
            batch.nextCursor !== null ||
            (lastScanned !== null && batch.items[batch.items.length - 1]?.incidentId !== lastScanned.incidentId)
          break
        }
        if (!batch.nextCursor) {
          moreAvailable = false
          break
        }
        scanCursor = decodeTimeCursor(batch.nextCursor)
        if (!scanCursor) {
          moreAvailable = false
          break
        }
      }

      const last = collected[collected.length - 1]
      return {
        items: collected.map(toIncidentDto),
        nextCursor: moreAvailable && last ? encodeTimeCursor(last.updatedAt, last.incidentId) : null,
      }
    },

    async decideMembership(
      caller: HumanCaller,
      incidentId: string,
      grievanceId: string,
      input: {
        readonly decision: 'CONFIRM' | 'REJECT'
        readonly reason: string
        readonly expectedVersion: number
        readonly idempotencyKey: string
      },
    ): Promise<Incident> {
      assertStaffCaller(caller)
      const trimmedReason = input.reason.trim()
      if (!trimmedReason) {
        throw new DomainError('VALIDATION', 'Decision reason is required')
      }
      const callerId = caller.principal.profile.userId
      const scope = `incident_member_decision:${incidentId}:${grievanceId}`
      const requestHash = hashRequestPayload({
        decision: input.decision,
        reason: trimmedReason,
        expectedVersion: input.expectedVersion,
      })

      return store.withTransaction(async tx => {
        // Lock the incident row first so concurrent retries under READ COMMITTED observe committed idempotency.
        const current = await tx.getIncidentForUpdate(incidentId)
        if (!current) {
          throw new DomainError('NOT_FOUND', 'Incident not found')
        }

        if (!canAccessIncident(caller.principal, current)) {
          throw new DomainError('FORBIDDEN', 'Not authorized to decide this incident group')
        }

        const existingIdem = await tx.getIdempotency(scope, callerId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return incidentSchema.parse(existingIdem.responseBody)
        }

        const member = current.members.find(m => m.grievanceId === grievanceId)
        if (!member) {
          throw new DomainError('NOT_FOUND', 'Grievance is not a member of this incident')
        }

        if (current.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale incident version')
        }

        const targetState = input.decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED'
        if (member.state === targetState) {
          throw new DomainError('CONFLICT', `Membership is already ${targetState}`)
        }

        if (targetState === 'CONFIRMED') {
          const alreadyConfirmedElsewhere = await tx.hasConfirmedMembershipElsewhere(grievanceId, incidentId)
          if (alreadyConfirmedElsewhere) {
            throw new DomainError('CONFLICT', 'Grievance is already confirmed in another incident group')
          }
        }

        const at = now().toISOString()
        const updatedMember = await tx.updateMemberDecision({
          incidentId,
          grievanceId,
          state: targetState,
          reviewerId: callerId,
          decisionReason: trimmedReason,
          reviewedAt: at,
        })
        if (!updatedMember) {
          throw new DomainError('CONFLICT', 'Concurrent membership update conflict')
        }

        const nextStatus = computeIncidentStatus(current.members, grievanceId, targetState)
        const updatedIncident = await tx.updateIncidentVersioned(incidentId, current.version, {
          status: nextStatus,
          updatedAt: at,
        })
        if (!updatedIncident) {
          throw new DomainError('CONFLICT', 'Concurrent incident version conflict')
        }

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId: caller.requestId,
          runId: null,
          targetId: incidentId,
          actor: caller.principal.profile.role,
          actorId: callerId,
          action: input.decision === 'CONFIRM' ? 'incident.member.confirm' : 'incident.member.reject',
          model: null,
          tool: null,
          confidence: null,
          policyVersion: null,
          reason: null,
          decisionSummary: sanitizeAuditSummary(
            `${targetState} grievance ${grievanceId} in incident ${incidentId}: ${trimmedReason}`,
          ),
          outcome: 'SUCCEEDED',
          at,
        })

        const refreshed = await tx.getIncidentForUpdate(incidentId)
        if (!refreshed) {
          throw new DomainError('INTERNAL', 'Failed to reload updated incident')
        }
        const dto = toIncidentDto(refreshed)
        await tx.saveIdempotency({
          scope,
          callerId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },
  }
}

export type IncidentService = ReturnType<typeof createIncidentService>
