import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import { dispatchKind, workOrder } from '@nivaran/contracts'

export type DispatchKind = z.infer<typeof dispatchKind>
export type WorkOrder = z.infer<typeof workOrder>

export type SimulatedDispatchInput = {
  readonly workOrderId: string
  readonly grievanceId: string
  readonly action: DispatchKind
  readonly dispatchChannel: string
}

export type SimulatedDispatchResult =
  | { readonly status: 'SENT' }
  | { readonly status: 'FAILED'; readonly reason: string }
  | {
      readonly status: 'COMPLETED'
      readonly receiptId: string
      readonly outcome: string
      readonly at: string
    }

export interface SimulatedDispatchAdapter {
  dispatch(input: SimulatedDispatchInput): Promise<SimulatedDispatchResult>
}

// Internal mock adapter only; never makes real outbound calls to placeholder contacts.
export function createSimulatedDispatchAdapter(options: {
  now?: () => Date
} = {}): SimulatedDispatchAdapter {
  const now = options.now ?? (() => new Date())
  return {
    async dispatch({ action, dispatchChannel }) {
      const timestamp = now().toISOString()
      const label = action.toLowerCase()
      return {
        status: 'COMPLETED',
        receiptId: randomUUID(),
        outcome: `Simulated ${label} action recorded via internal ${dispatchChannel} adapter`,
        at: timestamp,
      }
    },
  }
}
