import { DEFAULT_SLA_SCAN_INTERVAL_MS, type SlaScanResult } from './types.js'

export type SlaSchedulerStatus = {
  readonly running: boolean
  readonly inFlight: boolean
  readonly intervalMs: number
  readonly lastStartedAt: string | null
  readonly lastFinishedAt: string | null
  readonly lastResult: SlaScanResult | null
  readonly skippedOverlapCount: number
}

/**
 * Approved non-overlapping periodic SLA monitor scheduler.
 * - Prevents overlapping jobs in-process via an explicit `inFlight` guard.
 * - Cross-process mutual exclusion is enforced by `scanFn` via PostgreSQL advisory lock.
 * - Unrefs its interval timer so it never blocks graceful shutdown.
 */
export function createSlaScheduler(deps: {
  readonly scanFn: () => Promise<SlaScanResult>
  readonly intervalMs?: number
  readonly onError?: (error: unknown) => void
  readonly now?: () => Date
}) {
  const intervalMs = deps.intervalMs ?? DEFAULT_SLA_SCAN_INTERVAL_MS
  if (!Number.isInteger(intervalMs) || intervalMs < 10) {
    throw new Error('SLA scheduler intervalMs must be an integer >= 10ms')
  }
  const now = deps.now ?? (() => new Date())

  let timer: ReturnType<typeof setInterval> | null = null
  let inFlightPromise: Promise<SlaScanResult> | null = null
  let stopping = false
  let lastStartedAt: string | null = null
  let lastFinishedAt: string | null = null
  let lastResult: SlaScanResult | null = null
  let skippedOverlapCount = 0

  async function trigger(): Promise<SlaScanResult> {
    if (inFlightPromise) {
      skippedOverlapCount++
      const ts = now().toISOString()
      return {
        skipped: true,
        skipReason: 'ALREADY_RUNNING',
        scannedCount: 0,
        createdAlertCount: 0,
        deduplicatedAlertCount: 0,
        escalationCompletedCount: 0,
        escalationFailedCount: 0,
        createdAlerts: [],
        startedAt: ts,
        finishedAt: ts,
      }
    }

    const startedAt = now().toISOString()
    lastStartedAt = startedAt
    const run = (async () => {
      try {
        const result = await deps.scanFn()
        lastResult = result
        lastFinishedAt = result.finishedAt
        return result
      } catch (error) {
        lastFinishedAt = now().toISOString()
        deps.onError?.(error)
        throw error
      } finally {
        inFlightPromise = null
      }
    })()

    inFlightPromise = run
    return run
  }

  return {
    start(): void {
      if (timer || stopping) return
      stopping = false
      timer = setInterval(() => {
        if (stopping) return
        void trigger().catch(() => undefined)
      }, intervalMs)
      timer.unref?.()
    },

    async stop(): Promise<void> {
      stopping = true
      if (timer) {
        clearInterval(timer)
        timer = null
      }
      if (inFlightPromise) {
        await inFlightPromise.catch(() => undefined)
      }
    },

    trigger,

    getStatus(): SlaSchedulerStatus {
      return {
        running: timer !== null && !stopping,
        inFlight: inFlightPromise !== null,
        intervalMs,
        lastStartedAt,
        lastFinishedAt,
        lastResult,
        skippedOverlapCount,
      }
    },
  }
}

export type SlaScheduler = ReturnType<typeof createSlaScheduler>
