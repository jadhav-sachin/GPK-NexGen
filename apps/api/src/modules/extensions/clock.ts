import type { SimulatedClockState } from '@nivaran/contracts'

export type SimulatedClock = {
  now(): Date
  getState(): SimulatedClockState
  advanceSeconds(seconds: number): SimulatedClockState
  reset(): SimulatedClockState
}

export function createSimulatedClock(baseNow: () => Date = () => new Date()): SimulatedClock {
  let offsetSeconds = 0

  function current(): Date {
    return new Date(baseNow().getTime() + offsetSeconds * 1000)
  }

  return {
    now: current,
    getState(): SimulatedClockState {
      return {
        now: current().toISOString(),
        offsetSeconds,
      }
    },
    advanceSeconds(seconds: number): SimulatedClockState {
      if (!Number.isInteger(seconds) || seconds < 1) {
        throw new Error('advanceSeconds must be a positive integer')
      }
      offsetSeconds += seconds
      return {
        now: current().toISOString(),
        offsetSeconds,
      }
    },
    reset(): SimulatedClockState {
      offsetSeconds = 0
      return {
        now: current().toISOString(),
        offsetSeconds,
      }
    },
  }
}
