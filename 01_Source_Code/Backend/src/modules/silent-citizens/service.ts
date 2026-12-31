import { randomUUID } from 'node:crypto'
import {
  scanSilentCitizensResult,
  silentReminder,
  type ScanSilentCitizensInput,
  type ScanSilentCitizensResult,
  type SilentReminder,
} from '@nivaran/contracts'
import type { HumanCaller } from '../grievances/index.js'
import { DomainError } from '../policy/index.js'
import type { SilentCitizenStore } from './types.js'

export function createSilentCitizenService(deps: {
  readonly store: SilentCitizenStore
  readonly onFlagUrgentCase?: ((input: {
    readonly grievanceId: string
    readonly requestId: string
    readonly silentHours: number
  }) => Promise<void>) | undefined
  readonly now?: () => Date
}) {
  const now = deps.now ?? (() => new Date())

  return {
    async scanSilentCitizens(
      caller: HumanCaller,
      input: ScanSilentCitizensInput = {},
    ): Promise<ScanSilentCitizensResult> {
      const role = caller.principal.profile.role
      if (role !== 'officer' && role !== 'admin') {
        throw new DomainError('FORBIDDEN', 'Only authorized staff can run silent-citizen scans')
      }
      const reminderAfterHours = input.reminderAfterHours ?? 48
      const urgentAfterHours = input.urgentAfterHours ?? 72
      const nowDate = now()
      const cutoffIso = new Date(nowDate.getTime() - reminderAfterHours * 3_600_000).toISOString()

      const candidates = await deps.store.findSilentCandidates(cutoffIso, 100)
      let remindersCreated = 0
      let urgentFlagsCreated = 0

      for (const c of candidates) {
        if (role === 'officer' && c.departmentId !== caller.principal.profile.departmentId) {
          continue
        }
        const silentHours = Math.max(
          0,
          Math.round(((nowDate.getTime() - Date.parse(c.updatedAt)) / 3_600_000) * 10) / 10,
        )
        const urgentHumanFlag =
          c.priority === 'HIGH' || c.priority === 'CRITICAL' || silentHours >= urgentAfterHours

        const created = await deps.store.insertReminder({
          reminderId: randomUUID(),
          grievanceId: c.grievanceId,
          citizenId: c.citizenId,
          resolutionVersion: c.resolutionVersion,
          silentHours,
          urgentHumanFlag,
          createdAt: nowDate.toISOString(),
        })
        if (created) {
          remindersCreated += 1
          if (urgentHumanFlag) {
            urgentFlagsCreated += 1
            if (deps.onFlagUrgentCase) {
              await deps.onFlagUrgentCase({
                grievanceId: c.grievanceId,
                requestId: caller.requestId,
                silentHours,
              }).catch(() => {})
            }
          }
        }
      }

      return scanSilentCitizensResult.parse({
        scannedCount: candidates.length,
        remindersCreated,
        urgentFlagsCreated,
        silenceNeverImpliesAgreement: true,
      })
    },

    async listReminders(caller: HumanCaller, limit = 20): Promise<SilentReminder[]> {
      const role = caller.principal.profile.role
      const safeLimit = Math.max(1, Math.min(100, limit))
      if (role === 'citizen') {
        const rows = await deps.store.listReminders({
          citizenId: caller.principal.profile.userId,
          limit: safeLimit,
        })
        return rows.map(r => silentReminder.parse(r))
      }
      if (role === 'officer') {
        if (!caller.principal.profile.departmentId) return []
        const rows = await deps.store.listReminders({
          departmentId: caller.principal.profile.departmentId,
          limit: safeLimit,
        })
        return rows.map(r => silentReminder.parse(r))
      }
      const rows = await deps.store.listReminders({ limit: safeLimit })
      return rows.map(r => silentReminder.parse(r))
    },
  }
}

export type SilentCitizenService = ReturnType<typeof createSilentCitizenService>
