import { LangfuseSpanProcessor } from '@langfuse/otel'
import { TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { id } from '@nivaran/contracts'
import type { Settings } from '../../config/env.js'

export interface TraceBoundary {
  startHealth(requestId: string): (status: number) => void
  shutdown(): Promise<void>
}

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
      otelSpan.instrumentationScope.name === 'nivaran.api' && otelSpan.name === 'api.health',
  }))
}
