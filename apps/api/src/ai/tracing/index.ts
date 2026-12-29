import { LangfuseSpanProcessor } from '@langfuse/otel'
import { TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { id } from '@nivaran/contracts'
import type { Settings } from '../../config/env.js'

export type AssignmentTraceOutcome = 'ASSIGNED' | 'REVIEW' | 'RETRY' | 'FAILED' | 'STALE_LEASE'

export interface TraceBoundary {
  startHealth(requestId: string): (status: number) => void
  startAssignmentRun(params: {
    requestId: string
    runId: string
    grievanceId: string | null
  }): (result: {
    outcome: AssignmentTraceOutcome
    policyVersion?: string | null
    reason?: string | null
  }) => void
  shutdown(): Promise<void>
}

const HEX_64 = /^[0-9a-f]{64}$/
const SAFE_REASON = /^[A-Z_]{1,40}$/

// Dedicated provider: no global auto-instrumentation, inbound context, headers or bodies.
export function instrument(processor: SpanProcessor): TraceBoundary {
  const provider = new TracerProvider({ spanProcessors: [processor] })
  const tracer = provider.getTracer('nivaran.api')
  return {
    startHealth(requestId) {
      const span = tracer.startSpan('api.health', {
        attributes: { 'langfuse.trace.metadata.requestId': id.parse(requestId) },
      })
      return status => {
        span.setAttribute('http.response.status_code', status)
        span.end()
      }
    },
    startAssignmentRun({ requestId, runId, grievanceId }) {
      const span = tracer.startSpan('assignment.run', {
        attributes: {
          'langfuse.trace.metadata.requestId': id.parse(requestId),
          'langfuse.trace.metadata.runId': id.parse(runId),
          ...(grievanceId ? { 'langfuse.trace.metadata.grievanceId': id.parse(grievanceId) } : {}),
        },
      })
      let ended = false
      return ({ outcome, policyVersion, reason }) => {
        if (ended) return
        ended = true
        span.setAttribute('nivaran.workflow.outcome', outcome)
        if (policyVersion && HEX_64.test(policyVersion)) {
          span.setAttribute('nivaran.policy.version', policyVersion)
        }
        if (reason && SAFE_REASON.test(reason)) {
          span.setAttribute('nivaran.review.reason', reason)
        }
        span.end()
      }
    },
    shutdown: () => provider.shutdown(),
  }
}

export function createTracing(config: Settings): TraceBoundary | undefined {
  if (!config.TRACE_EXPORT || !config.LANGFUSE_PUBLIC_KEY || !config.LANGFUSE_SECRET_KEY) return
  return instrument(new LangfuseSpanProcessor({
    publicKey: config.LANGFUSE_PUBLIC_KEY, secretKey: config.LANGFUSE_SECRET_KEY,
    baseUrl: config.LANGFUSE_BASE_URL, environment: config.NODE_ENV,
    mediaUploadEnabled: false, timeout: 3,
    shouldExportSpan: ({ otelSpan }) =>
      otelSpan.instrumentationScope.name === 'nivaran.api' &&
      (otelSpan.name === 'api.health' || otelSpan.name === 'assignment.run'),
  }))
}
