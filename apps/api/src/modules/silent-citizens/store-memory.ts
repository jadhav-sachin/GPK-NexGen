import type { SilentReminder } from '@nivaran/contracts'
import type { SilentCandidate, SilentCitizenStore } from './types.js'

function toDto(record: SilentReminder & { citizenId: string }): SilentReminder {
  return {
    reminderId: record.reminderId,
    grievanceId: record.grievanceId,
    reference: record.reference,
    status: record.status,
    priority: record.priority,
    departmentId: record.departmentId,
    resolutionVersion: record.resolutionVersion,
    silentHours: record.silentHours,
    urgentHumanFlag: record.urgentHumanFlag,
    silenceNeverImpliesAgreement: record.silenceNeverImpliesAgreement,
    createdAt: record.createdAt,
    acknowledgedAt: record.acknowledgedAt,
  }
}

export function createInMemorySilentCitizenStore(deps?: {
  readonly listCandidates?: () => SilentCandidate[]
}): SilentCitizenStore {
  const reminders: Array<SilentReminder & { citizenId: string }> = []

  return {
    async findSilentCandidates(cutoffIso, limit) {
      const all = deps?.listCandidates ? deps.listCandidates() : []
      return all
        .filter(c => c.status === 'RESOLVED' && c.updatedAt <= cutoffIso)
        .slice(0, limit)
    },

    async hasReminder(grievanceId, resolutionVersion) {
      return reminders.some(
        r => r.grievanceId === grievanceId && r.resolutionVersion === resolutionVersion,
      )
    },

    async insertReminder(input) {
      const exists = reminders.some(
        r => r.grievanceId === input.grievanceId && r.resolutionVersion === input.resolutionVersion,
      )
      if (exists) return null
      const candidate = deps?.listCandidates?.().find(c => c.grievanceId === input.grievanceId)
      const record: SilentReminder & { citizenId: string } = {
        reminderId: input.reminderId,
        grievanceId: input.grievanceId,
        citizenId: input.citizenId,
        reference: candidate?.reference ?? 'NV-000000',
        status: candidate?.status ?? 'RESOLVED',
        priority: candidate?.priority ?? 'MEDIUM',
        departmentId: candidate?.departmentId ?? null,
        resolutionVersion: input.resolutionVersion,
        silentHours: input.silentHours,
        urgentHumanFlag: input.urgentHumanFlag,
        silenceNeverImpliesAgreement: true,
        createdAt: input.createdAt,
        acknowledgedAt: null,
      }
      reminders.unshift(record)
      return structuredClone(toDto(record))
    },

    async listReminders({ citizenId, departmentId, limit }) {
      return reminders
        .filter(r => {
          if (citizenId && r.citizenId !== citizenId) return false
          if (departmentId && r.departmentId !== departmentId) return false
          return true
        })
        .slice(0, limit)
        .map(r => structuredClone(toDto(r)))
    },
  }
}
