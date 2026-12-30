import type { SilentReminder } from '@nivaran/contracts'
import type { GrievancePriority, GrievanceStatus } from '../grievances/index.js'

export type SilentCandidate = {
  readonly grievanceId: string
  readonly reference: string
  readonly citizenId: string
  readonly departmentId: string | null
  readonly status: GrievanceStatus
  readonly priority: GrievancePriority
  readonly resolutionVersion: number | null
  readonly updatedAt: string
}

export interface SilentCitizenStore {
  findSilentCandidates(cutoffIso: string, limit: number): Promise<SilentCandidate[]>
  hasReminder(grievanceId: string, resolutionVersion: number | null): Promise<boolean>
  insertReminder(input: {
    readonly reminderId: string
    readonly grievanceId: string
    readonly citizenId: string
    readonly resolutionVersion: number | null
    readonly silentHours: number
    readonly urgentHumanFlag: boolean
    readonly createdAt: string
  }): Promise<SilentReminder | null>
  listReminders(filter: {
    readonly citizenId?: string | null | undefined
    readonly departmentId?: string | null | undefined
    readonly limit: number
  }): Promise<SilentReminder[]>
}
