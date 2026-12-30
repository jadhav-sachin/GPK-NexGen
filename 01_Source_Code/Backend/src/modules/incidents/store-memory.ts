import type { AuditEventDto } from '../grievances/index.js'
import { DomainError, encodeTimeCursor } from '../policy/index.js'
import type {
  GrievanceEmbeddingRecord,
  IncidentIdempotencyRecord,
  IncidentStore,
  IncidentTx,
  OperationalGrievance,
  StoredIncident,
  StoredIncidentMember,
  StoredIncidentWithMembers,
} from './types.js'

type StoredMemberRow = Omit<
  StoredIncidentMember,
  'reference' | 'citizenId' | 'departmentId' | 'grievanceStatus' | 'identityHiding' | 'submittedAt'
>

export function createInMemoryIncidentStore(seed?: {
  readonly grievances?: readonly OperationalGrievance[]
  readonly auditLogs?: Array<AuditEventDto & { readonly actorId: string; readonly decisionSummary: string }>
}) {
  const grievances = new Map<string, OperationalGrievance>(
    (seed?.grievances ?? []).map(g => [g.grievanceId, g]),
  )
  const embeddings = new Map<string, GrievanceEmbeddingRecord>()
  const incidents = new Map<string, StoredIncident>()
  const members = new Map<string, StoredMemberRow>()
  const idempotency = new Map<string, IncidentIdempotencyRecord>()
  const auditLogs: Array<AuditEventDto & { readonly actorId: string; readonly decisionSummary: string }> =
    seed?.auditLogs ?? []

  let queue = Promise.resolve()

  function memberKey(incidentId: string, grievanceId: string) {
    return `${incidentId}:${grievanceId}`
  }

  function embeddingKey(grievanceId: string, model: string) {
    return `${grievanceId}:${model}`
  }

  function idemKey(scope: string, callerId: string, key: string) {
    return `${scope}:${callerId}:${key}`
  }

  function hydrateIncident(base: StoredIncident): StoredIncidentWithMembers {
    const rows: StoredIncidentMember[] = []
    for (const row of members.values()) {
      if (row.incidentId !== base.incidentId) continue
      const g = grievances.get(row.grievanceId)
      if (!g) continue
      rows.push({
        ...row,
        reference: g.reference,
        citizenId: g.citizenId,
        departmentId: g.departmentId,
        grievanceStatus: g.status,
        identityHiding: g.identityHiding,
        submittedAt: g.submittedAt,
      })
    }
    rows.sort((a, b) => a.grievanceId.localeCompare(b.grievanceId))
    return { ...base, members: rows }
  }

  function attachEmbedding(g: OperationalGrievance, model?: string): OperationalGrievance {
    if (!model || g.embedding) return g
    const stored = embeddings.get(embeddingKey(g.grievanceId, model))
    if (!stored) return g
    return {
      ...g,
      embedding: {
        model: stored.model,
        dimensions: stored.dimensions,
        values: stored.embedding,
      },
    }
  }

  const store: IncidentStore & {
    putGrievance(g: OperationalGrievance): void
    getAuditLogs(): typeof auditLogs
  } = {
    putGrievance(g) {
      grievances.set(g.grievanceId, g)
    },
    getAuditLogs() {
      return auditLogs
    },

    async withTransaction<T>(fn: (tx: IncidentTx) => Promise<T>): Promise<T> {
      let release!: () => void
      const next = new Promise<void>(resolve => {
        release = resolve
      })
      const prev = queue
      queue = prev.then(() => next)
      await prev

      // Simple rollback snapshots for transactional correctness in unit tests.
      const incidentsSnap = new Map(incidents)
      const membersSnap = new Map(members)
      const idemSnap = new Map(idempotency)
      const auditLen = auditLogs.length

      const tx: IncidentTx = {
        async getIdempotency(scope, callerId, key) {
          return idempotency.get(idemKey(scope, callerId, key)) ?? null
        },
        async saveIdempotency(record) {
          idempotency.set(idemKey(record.scope, record.callerId, record.idempotencyKey), record)
        },
        async getIncidentForUpdate(incidentId) {
          const found = incidents.get(incidentId)
          return found ? hydrateIncident(found) : null
        },
        async findMatchingIncidentForUpdate({ categoryId, broadLocation, kind }) {
          const matches = [...incidents.values()]
            .filter(
              inc =>
                inc.categoryId === categoryId &&
                inc.broadLocation === broadLocation &&
                inc.kind === kind &&
                (inc.status === 'CANDIDATE' || inc.status === 'CONFIRMED'),
            )
            .sort((a, b) => {
              const cmp = b.updatedAt.localeCompare(a.updatedAt)
              return cmp !== 0 ? cmp : b.incidentId.localeCompare(a.incidentId)
            })
          const first = matches[0]
          return first ? hydrateIncident(first) : null
        },
        async insertIncident(record) {
          incidents.set(record.incidentId, record)
          return record
        },
        async updateIncidentVersioned(incidentId, expectedVersion, patch) {
          const current = incidents.get(incidentId)
          if (!current || current.version !== expectedVersion) return null
          const updated: StoredIncident = {
            ...current,
            status: patch.status ?? current.status,
            evidenceSummary: patch.evidenceSummary ?? current.evidenceSummary,
            windowDays: patch.windowDays ?? current.windowDays,
            version: current.version + 1,
            updatedAt: patch.updatedAt,
          }
          incidents.set(incidentId, updated)
          return updated
        },
        async insertMember(record) {
          const key = memberKey(record.incidentId, record.grievanceId)
          if (members.has(key)) return
          members.set(key, {
            incidentId: record.incidentId,
            grievanceId: record.grievanceId,
            state: record.state,
            relation: record.relation,
            score: record.score,
            evidence: record.evidence,
            reviewerId: null,
            decisionReason: null,
            reviewedAt: null,
            createdAt: record.at,
            updatedAt: record.at,
          })
        },
        async updateMemberDecision({ incidentId, grievanceId, state, reviewerId, decisionReason, reviewedAt }) {
          const key = memberKey(incidentId, grievanceId)
          const current = members.get(key)
          if (!current) return false
          if (state === 'CONFIRMED') {
            for (const row of members.values()) {
              if (row.grievanceId === grievanceId && row.incidentId !== incidentId && row.state === 'CONFIRMED') {
                throw new DomainError('CONFLICT', 'Grievance is already confirmed in another incident group')
              }
            }
          }
          members.set(key, {
            ...current,
            state,
            reviewerId,
            decisionReason,
            reviewedAt,
            updatedAt: reviewedAt,
          })
          return true
        },
        async hasConfirmedMembershipElsewhere(grievanceId, excludeIncidentId) {
          for (const row of members.values()) {
            if (row.grievanceId === grievanceId && row.incidentId !== excludeIncidentId && row.state === 'CONFIRMED') {
              return true
            }
          }
          return false
        },
        async hasRejectedPair(grievanceIdA, grievanceIdB) {
          const byIncident = new Map<string, StoredMemberRow[]>()
          for (const row of members.values()) {
            const list = byIncident.get(row.incidentId) ?? []
            list.push(row)
            byIncident.set(row.incidentId, list)
          }
          for (const list of byIncident.values()) {
            const a = list.find(m => m.grievanceId === grievanceIdA)
            const b = list.find(m => m.grievanceId === grievanceIdB)
            if (a && b && (a.state === 'REJECTED' || b.state === 'REJECTED')) {
              return true
            }
          }
          return false
        },
        async insertAuditLog(entry) {
          auditLogs.push(entry)
        },
      }

      try {
        return await fn(tx)
      } catch (error) {
        incidents.clear()
        for (const [k, v] of incidentsSnap) incidents.set(k, v)
        members.clear()
        for (const [k, v] of membersSnap) members.set(k, v)
        idempotency.clear()
        for (const [k, v] of idemSnap) idempotency.set(k, v)
        auditLogs.length = auditLen
        throw error
      } finally {
        release()
      }
    },

    async getOperationalGrievance(grievanceId, model) {
      const found = grievances.get(grievanceId)
      return found ? attachEmbedding(found, model) : null
    },

    async listPeerGrievances({ excludeGrievanceId, sinceIso, untilIso, categoryId, model, limit }) {
      const sinceMs = Date.parse(sinceIso)
      const untilMs = Date.parse(untilIso)
      return [...grievances.values()]
        .filter(g => {
          if (g.grievanceId === excludeGrievanceId) return false
          const ms = Date.parse(g.submittedAt)
          if (ms < sinceMs || ms > untilMs) return false
          if (categoryId && g.categoryId !== categoryId) return false
          return true
        })
        .sort((a, b) => {
          const cmp = b.submittedAt.localeCompare(a.submittedAt)
          return cmp !== 0 ? cmp : a.grievanceId.localeCompare(b.grievanceId)
        })
        .slice(0, limit)
        .map(g => attachEmbedding(g, model))
    },

    async upsertGrievanceEmbedding(record) {
      embeddings.set(embeddingKey(record.grievanceId, record.model), record)
    },

    async getIncident(incidentId) {
      const found = incidents.get(incidentId)
      return found ? hydrateIncident(found) : null
    },

    async listIncidents({ cursor, limit }) {
      const sorted = [...incidents.values()].sort((a, b) => {
        const cmp = b.updatedAt.localeCompare(a.updatedAt)
        return cmp !== 0 ? cmp : b.incidentId.localeCompare(a.incidentId)
      })
      const filtered = cursor
        ? sorted.filter(
            inc =>
              inc.updatedAt < cursor.at ||
              (inc.updatedAt === cursor.at && inc.incidentId < cursor.id),
          )
        : sorted
      const hasMore = filtered.length > limit
      const slice = hasMore ? filtered.slice(0, limit) : filtered
      const last = slice[slice.length - 1]
      return {
        items: slice.map(hydrateIncident),
        nextCursor: hasMore && last ? encodeTimeCursor(last.updatedAt, last.incidentId) : null,
      }
    },
  }

  return store
}
