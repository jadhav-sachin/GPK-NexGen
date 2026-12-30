import { LangfuseSpanProcessor } from '@langfuse/otel'
import { context, trace, type Span } from '@opentelemetry/api'
import { TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { id } from '@nivaran/contracts'
import type { Settings } from '../../config/env.js'
import type { ReviewReason } from '../../modules/policy/index.js'

export type AssignmentTraceOutcome = 'ASSIGNED' | 'REVIEW' | 'RETRY' | 'FAILED' | 'STALE_LEASE'
export type WorkflowTraceOutcome = 'RESOLVED' | 'ASSIGNED' | 'REVIEW' | 'RETRY' | 'FAILED' | 'STALE_LEASE'
export type ToolTraceOutcome = 'SUCCEEDED' | 'DENIED' | 'FAILED' | 'REVIEW'

export const ALLOWED_SPAN_NAMES = new Set([
  'api.health',
  'intake.extract',
  'intake.confirm',
  'retrieval.search',
  'assignment.run',
  'workflow.run',
  'policy.gate',
  'tool.call',
  'workflow.recovery',
])

const HEX_64 = /^[0-9a-f]{64}$/
const HEX_32 = /^[0-9a-f]{32}$/
const ALL_ZERO_TRACE = /^0{32}$/
const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/
const SAFE_REASON = /^[A-Z_]{1,40}$/
const SAFE_SOURCE_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const MAX_SUMMARY_LENGTH = 200
const MAX_EVIDENCE_IDS = 5

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const BEARER_RE = /Bearer\s+\S+/gi
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g
const SECRET_TOKEN_RE = /\b(?:AIza[0-9A-Za-z_-]{20,}|(?:sk|pk)-lf-[0-9A-Za-z_-]{12,}|sb_(?:secret|publishable)_[0-9A-Za-z_-]{10,})\b/g
const PHONE_OR_DATE_RE =
  /(\b\d{4}[-/]\d{2}[-/]\d{2}\b)|((?<![A-Za-z0-9_-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?|\d{2,5}[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}(?![A-Za-z0-9_-]))/g
const URL_RE = /https?:\/\/[^\s,;)]+/gi
const AADHAAR_LIKE_RE = /(?<![A-Za-z0-9_-])\d{4}[\s-]\d{4}[\s-]\d{4}(?![A-Za-z0-9_-])/g

export function isValidTraceId(value: string | null | undefined): value is string {
  return typeof value === 'string' && HEX_32.test(value) && !ALL_ZERO_TRACE.test(value)
}

export function sanitizeTraceIdValue(value: string | null | undefined): string | null {
  if (!value) return null
  return id.safeParse(value).success ? value : null
}

export function sanitizeTraceCode(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  return SAFE_CODE.test(trimmed) ? trimmed : null
}

export function sanitizeTraceReason(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  return SAFE_REASON.test(trimmed) ? trimmed : null
}

export function sanitizeTraceEvidenceIds(values: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(values)) return []
  const out: string[] = []
  for (const v of values) {
    if (typeof v === 'string' && SAFE_SOURCE_ID.test(v.trim())) {
      out.push(v.trim())
      if (out.length >= MAX_EVIDENCE_IDS) break
    }
  }
  return out
}

/**
 * Produces a concise, redacted decision summary suitable for public synthetic traces.
 * Strips control chars, Bearer tokens, JWTs, API/Langfuse keys, emails, URLs, Aadhaar-like IDs,
 * and 10-15 digit phone numbers. Truncates strictly to MAX_SUMMARY_LENGTH.
 */
export function sanitizeTraceSummary(input: string | null | undefined): string | null {
  if (!input || typeof input !== 'string') return null
  const withoutControls = Array.from(input, ch => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : ch
  }).join('')
  const redacted = withoutControls
    .replace(BEARER_RE, '[TOKEN]')
    .replace(JWT_RE, '[TOKEN]')
    .replace(SECRET_TOKEN_RE, '[SECRET]')
    .replace(EMAIL_RE, '[EMAIL]')
    .replace(URL_RE, '[URL]')
    .replace(AADHAAR_LIKE_RE, '[ID]')
    .replace(PHONE_OR_DATE_RE, (full, dateMatch?: string) => {
      if (dateMatch) return full
      const digits = full.replace(/\D/g, '')
      if (digits.length < 10 || digits.length > 15) return full
      return '[PHONE]'
    })
    .replace(/\s+/g, ' ')
    .trim()
  if (!redacted) return null
  return redacted.length > MAX_SUMMARY_LENGTH ? redacted.slice(0, MAX_SUMMARY_LENGTH).trim() : redacted
}

const ALLOWED_ATTR_PREFIXES = [
  'langfuse.trace.metadata.',
  'langfuse.observation.metadata.',
  'nivaran.',
  'http.response.status_code',
]

const FORBIDDEN_ATTR_KEYS = /(?:prompt|reasoning|thought|complaint|description|message|content|transcript|email|phone|mobile|name|address|location|exact|identity|password|secret|token|authorization|cookie|header|body|api_?key)/i

/**
 * Filters arbitrary attributes down to strictly allowlisted, redacted scalar/string-array keys.
 * Blocks raw prompts, hidden reasoning, identity, exact locations, complaints, and credentials.
 */
export function filterAllowlistedTraceAttributes(
  raw: Record<string, unknown>,
): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED_ATTR_PREFIXES.some(prefix => key === prefix || key.startsWith(prefix))) continue
    if (FORBIDDEN_ATTR_KEYS.test(key)) continue
    if (typeof value === 'boolean') {
      out[key] = value
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value
    } else if (typeof value === 'string') {
      const safe = key.endsWith('.decisionSummary')
        ? sanitizeTraceSummary(value)
        : key.endsWith('.policyVersion')
          ? (HEX_64.test(value) ? value : null)
          : key.endsWith('.reason')
            ? sanitizeTraceReason(value)
            : key.endsWith('Id')
              ? sanitizeTraceIdValue(value) ?? sanitizeTraceCode(value)
              : sanitizeTraceCode(value)
      if (safe !== null) out[key] = safe
    } else if (Array.isArray(value) && key.endsWith('.evidenceIds')) {
      out[key] = sanitizeTraceEvidenceIds(value as string[])
    }
  }
  return out
}

function safeCall(fn: () => void): void {
  try {
    fn()
  } catch {
    // Tracing failure must never break business logic, intake, workflows, or durable audit logs.
  }
}

export type ActiveRunSpan = {
  readonly traceId: string | null
  recordRetrieval(params: {
    readonly retrievalMode: 'VECTOR' | 'KEYWORD' | 'NONE'
    readonly fallbackReason?: string | null | undefined
    readonly evidenceIds?: readonly string[] | undefined
    readonly totalMatches: number
    readonly insufficientEvidence?: boolean | undefined
    readonly model?: string | null | undefined
    readonly dimensions?: number | null | undefined
  }): void
  recordPolicyGate(params: {
    readonly targetStatus: 'ASSIGNED' | 'HUMAN_REVIEW'
    readonly reason?: ReviewReason | string | null | undefined
    readonly policyVersion?: string | null | undefined
    readonly sensitive?: boolean | undefined
    readonly identityHiding?: boolean | undefined
    readonly autoResolutionAllowed?: boolean | undefined
    readonly decisionSummary?: string | null | undefined
  }): void
  recordToolCall(params: {
    readonly tool: string
    readonly outcome: ToolTraceOutcome
    readonly workOrderId?: string | null | undefined
    readonly receiptId?: string | null | undefined
    readonly departmentId?: string | null | undefined
    readonly resolutionVersion?: number | null | undefined
    readonly errorCode?: string | null | undefined
    readonly decisionSummary?: string | null | undefined
  }): void
  recordRecovery(params: {
    readonly attempt: number
    readonly maxAttempts: number
    readonly nextState: 'RETRY' | 'FAILED' | 'REVIEW' | 'SUCCEEDED'
    readonly errorCode?: string | null | undefined
    readonly recovered?: boolean | undefined
    readonly decisionSummary?: string | null | undefined
  }): void
  end(result: {
    readonly outcome: AssignmentTraceOutcome | WorkflowTraceOutcome
    readonly policyVersion?: string | null | undefined
    readonly reason?: string | null | undefined
    readonly decisionSummary?: string | null | undefined
  }): void
}

const NOOP_RUN_SPAN: ActiveRunSpan = {
  traceId: null,
  recordRetrieval() {},
  recordPolicyGate() {},
  recordToolCall() {},
  recordRecovery() {},
  end() {},
}

export interface TraceBoundary {
  startHealth(requestId: string): (status: number) => void
  startIntakeExtract(params: {
    requestId: string
    conversationId: string
    language: string
    source: 'text' | 'transcript'
  }): (result: {
    outcome: 'SUCCEEDED' | 'FALLBACK' | 'FAILED'
    missingFieldCount?: number
    hasCategorySuggestion?: boolean
    fallbackReason?: string | null
    decisionSummary?: string | null
  }) => void
  startIntakeConfirm(params: {
    requestId: string
    conversationId: string
    draftVersion: number
  }): (result: {
    outcome: 'SUCCEEDED' | 'FAILED'
    grievanceId?: string | null
    runId?: string | null
    policyVersion?: string | null
    errorCode?: string | null
    decisionSummary?: string | null
  }) => void
  startRetrieval(params: {
    requestId?: string | null
    categoryId?: string | null
  }): (result: {
    retrievalMode: 'VECTOR' | 'KEYWORD' | 'NONE'
    fallbackReason?: string | null
    evidenceIds?: readonly string[]
    totalMatches: number
    insufficientEvidence?: boolean
    model?: string | null
    dimensions?: number | null
  }) => void
  startAssignmentRun(params: {
    requestId: string
    runId: string
    grievanceId: string | null
  }): ActiveRunSpan & ((result: {
    outcome: AssignmentTraceOutcome
    policyVersion?: string | null
    reason?: string | null
    decisionSummary?: string | null
  }) => void)
  startWorkflowRun(params: {
    requestId: string
    runId: string
    grievanceId: string | null
    workflow: 'ASSIGNMENT' | 'FULL_WORKFLOW'
  }): ActiveRunSpan
  shutdown(): Promise<void>
}

function setSafeAttr(
  span: { setAttribute(k: string, v: string | number | boolean | string[]): void },
  key: string,
  value: string | number | boolean | string[] | null | undefined,
): void {
  if (value === null || value === undefined) return
  span.setAttribute(key, value)
}

function readSpanTraceId(span: Span): string | null {
  try {
    const tid = span.spanContext().traceId
    return isValidTraceId(tid) ? tid : null
  } catch {
    return null
  }
}

// Dedicated provider: no global auto-instrumentation, inbound context, headers, prompts, PII, or bodies.
export function instrument(processor: SpanProcessor): TraceBoundary {
  const provider = new TracerProvider({ spanProcessors: [processor] })
  const tracer = provider.getTracer('nivaran.api')

  function createRunSpanHandle(spanName: 'assignment.run' | 'workflow.run', params: {
    requestId: string
    runId: string
    grievanceId: string | null
    workflow?: string
    emitChildSpans?: boolean
  }): ActiveRunSpan {
    let parentSpan: Span
    try {
      const attrs: Record<string, string> = {}
      const reqId = sanitizeTraceIdValue(params.requestId)
      const rId = sanitizeTraceIdValue(params.runId)
      const gId = sanitizeTraceIdValue(params.grievanceId)
      if (reqId) attrs['langfuse.trace.metadata.requestId'] = reqId
      if (rId) attrs['langfuse.trace.metadata.runId'] = rId
      if (gId) attrs['langfuse.trace.metadata.grievanceId'] = gId
      if (params.workflow) {
        const wf = sanitizeTraceCode(params.workflow)
        if (wf) attrs['nivaran.workflow.name'] = wf
      }
      parentSpan = tracer.startSpan(spanName, { attributes: attrs })
    } catch {
      return NOOP_RUN_SPAN
    }

    const parentCtx = trace.setSpan(context.active(), parentSpan)
    const traceId = readSpanTraceId(parentSpan)
    const emitChildSpans = params.emitChildSpans ?? (spanName === 'workflow.run')
    let ended = false

    const recordStep = (name: string, fn: (target: {
      setAttribute(k: string, v: string | number | boolean | string[]): void
    }) => void) => {
      safeCall(() => {
        if (ended) return
        if (emitChildSpans) {
          // Pass parentCtx explicitly so child spans link deterministically without global AsyncLocalStorage state.
          const child = tracer.startSpan(name, {}, parentCtx)
          try {
            fn(child)
          } finally {
            child.end()
          }
          return
        }
        // For single-span assignment.run compatibility (T08a), record structured redacted OTEL events on the root span.
        const eventAttrs: Record<string, string | number | boolean | string[]> = {}
        fn({
          setAttribute(k, v) { eventAttrs[k] = v },
        })
        parentSpan.addEvent(name, eventAttrs)
      })
    }

    return {
      traceId,
      recordRetrieval({ retrievalMode, fallbackReason, evidenceIds, totalMatches, insufficientEvidence, model, dimensions }) {
        recordStep('retrieval.search', child => {
          setSafeAttr(child, 'nivaran.retrieval.mode', sanitizeTraceCode(retrievalMode))
          setSafeAttr(child, 'nivaran.retrieval.fallbackReason', sanitizeTraceCode(fallbackReason))
          setSafeAttr(child, 'nivaran.retrieval.totalMatches', totalMatches)
          setSafeAttr(child, 'nivaran.retrieval.insufficientEvidence', insufficientEvidence)
          const safeIds = sanitizeTraceEvidenceIds(evidenceIds)
          if (safeIds.length > 0) child.setAttribute('nivaran.retrieval.evidenceIds', safeIds)
          setSafeAttr(child, 'nivaran.retrieval.model', sanitizeTraceCode(model))
          if (typeof dimensions === 'number' && Number.isInteger(dimensions) && dimensions > 0) {
            child.setAttribute('nivaran.retrieval.dimensions', dimensions)
          }
          const summary = sanitizeTraceSummary(
            `Retrieval ${retrievalMode} returned ${totalMatches} historical evidence item(s)` +
              (fallbackReason ? ` (fallback: ${fallbackReason})` : ''),
          )
          setSafeAttr(child, 'nivaran.decisionSummary', summary)
        })
      },
      recordPolicyGate({ targetStatus, reason, policyVersion, sensitive, identityHiding, autoResolutionAllowed, decisionSummary }) {
        recordStep('policy.gate', child => {
          setSafeAttr(child, 'nivaran.policy.targetStatus', sanitizeTraceCode(targetStatus))
          setSafeAttr(child, 'nivaran.review.reason', sanitizeTraceReason(reason))
          if (policyVersion && HEX_64.test(policyVersion)) {
            child.setAttribute('nivaran.policy.version', policyVersion)
          }
          setSafeAttr(child, 'nivaran.policy.sensitive', sensitive)
          setSafeAttr(child, 'nivaran.policy.identityHiding', identityHiding)
          setSafeAttr(child, 'nivaran.policy.autoResolutionAllowed', autoResolutionAllowed)
          const summary = sanitizeTraceSummary(
            decisionSummary ?? `Policy gate -> ${targetStatus}${reason ? ` (${reason})` : ''}`,
          )
          setSafeAttr(child, 'nivaran.decisionSummary', summary)
        })
      },
      recordToolCall({ tool, outcome, workOrderId, receiptId, departmentId, resolutionVersion, errorCode, decisionSummary }) {
        recordStep('tool.call', child => {
          setSafeAttr(child, 'nivaran.tool.name', sanitizeTraceCode(tool))
          setSafeAttr(child, 'nivaran.tool.outcome', sanitizeTraceCode(outcome))
          setSafeAttr(child, 'nivaran.tool.workOrderId', sanitizeTraceIdValue(workOrderId))
          setSafeAttr(child, 'nivaran.tool.receiptId', sanitizeTraceIdValue(receiptId))
          setSafeAttr(child, 'nivaran.tool.departmentId', sanitizeTraceCode(departmentId))
          if (typeof resolutionVersion === 'number' && Number.isInteger(resolutionVersion) && resolutionVersion > 0) {
            child.setAttribute('nivaran.tool.resolutionVersion', resolutionVersion)
          }
          setSafeAttr(child, 'nivaran.error.code', sanitizeTraceCode(errorCode))
          const summary = sanitizeTraceSummary(
            decisionSummary ?? `Tool ${tool} -> ${outcome}${errorCode ? ` (${errorCode})` : ''}`,
          )
          setSafeAttr(child, 'nivaran.decisionSummary', summary)
        })
      },
      recordRecovery({ attempt, maxAttempts, nextState, errorCode, recovered, decisionSummary }) {
        recordStep('workflow.recovery', child => {
          child.setAttribute('nivaran.recovery.attempt', attempt)
          child.setAttribute('nivaran.recovery.maxAttempts', maxAttempts)
          setSafeAttr(child, 'nivaran.recovery.nextState', sanitizeTraceCode(nextState))
          setSafeAttr(child, 'nivaran.error.code', sanitizeTraceCode(errorCode))
          setSafeAttr(child, 'nivaran.recovery.recovered', recovered)
          const summary = sanitizeTraceSummary(
            decisionSummary ??
              `Recovery attempt ${attempt}/${maxAttempts} -> ${nextState}${errorCode ? ` (${errorCode})` : ''}`,
          )
          setSafeAttr(child, 'nivaran.decisionSummary', summary)
        })
      },
      end({ outcome, policyVersion, reason, decisionSummary }) {
        safeCall(() => {
          if (ended) return
          ended = true
          setSafeAttr(parentSpan, 'nivaran.workflow.outcome', sanitizeTraceCode(outcome))
          if (policyVersion && HEX_64.test(policyVersion)) {
            parentSpan.setAttribute('nivaran.policy.version', policyVersion)
          }
          setSafeAttr(parentSpan, 'nivaran.review.reason', sanitizeTraceReason(reason))
          setSafeAttr(parentSpan, 'nivaran.decisionSummary', sanitizeTraceSummary(decisionSummary))
          parentSpan.end()
        })
      },
    }
  }

  return {
    startHealth(requestId) {
      let span: Span | undefined
      safeCall(() => {
        const reqId = sanitizeTraceIdValue(requestId)
        span = tracer.startSpan('api.health', {
          attributes: reqId ? { 'langfuse.trace.metadata.requestId': reqId } : {},
        })
      })
      return status => safeCall(() => {
        if (!span) return
        span.setAttribute('http.response.status_code', status)
        span.end()
      })
    },

    startIntakeExtract({ requestId, conversationId, language, source }) {
      let span: Span | undefined
      safeCall(() => {
        const attrs: Record<string, string> = {}
        const reqId = sanitizeTraceIdValue(requestId)
        const convId = sanitizeTraceIdValue(conversationId)
        if (reqId) attrs['langfuse.trace.metadata.requestId'] = reqId
        if (convId) attrs['langfuse.trace.metadata.conversationId'] = convId
        const lang = sanitizeTraceCode(language)
        if (lang) attrs['nivaran.intake.language'] = lang
        attrs['nivaran.intake.source'] = source
        span = tracer.startSpan('intake.extract', { attributes: attrs })
      })
      let ended = false
      return ({ outcome, missingFieldCount, hasCategorySuggestion, fallbackReason, decisionSummary }) =>
        safeCall(() => {
          if (!span || ended) return
          ended = true
          setSafeAttr(span, 'nivaran.intake.outcome', sanitizeTraceCode(outcome))
          if (typeof missingFieldCount === 'number' && Number.isInteger(missingFieldCount) && missingFieldCount >= 0) {
            span.setAttribute('nivaran.intake.missingFieldCount', missingFieldCount)
          }
          setSafeAttr(span, 'nivaran.intake.hasCategorySuggestion', hasCategorySuggestion)
          setSafeAttr(span, 'nivaran.intake.fallbackReason', sanitizeTraceCode(fallbackReason))
          setSafeAttr(span, 'nivaran.decisionSummary', sanitizeTraceSummary(
            decisionSummary ?? `Intake extraction -> ${outcome}${fallbackReason ? ` (${fallbackReason})` : ''}`,
          ))
          span.end()
        })
    },

    startIntakeConfirm({ requestId, conversationId, draftVersion }) {
      let span: Span | undefined
      safeCall(() => {
        const attrs: Record<string, string | number> = { 'nivaran.intake.draftVersion': draftVersion }
        const reqId = sanitizeTraceIdValue(requestId)
        const convId = sanitizeTraceIdValue(conversationId)
        if (reqId) attrs['langfuse.trace.metadata.requestId'] = reqId
        if (convId) attrs['langfuse.trace.metadata.conversationId'] = convId
        span = tracer.startSpan('intake.confirm', { attributes: attrs })
      })
      let ended = false
      return ({ outcome, grievanceId, runId, policyVersion, errorCode, decisionSummary }) =>
        safeCall(() => {
          if (!span || ended) return
          ended = true
          setSafeAttr(span, 'nivaran.intake.outcome', sanitizeTraceCode(outcome))
          setSafeAttr(span, 'langfuse.trace.metadata.grievanceId', sanitizeTraceIdValue(grievanceId))
          setSafeAttr(span, 'langfuse.trace.metadata.runId', sanitizeTraceIdValue(runId))
          if (policyVersion && HEX_64.test(policyVersion)) {
            span.setAttribute('nivaran.policy.version', policyVersion)
          }
          setSafeAttr(span, 'nivaran.error.code', sanitizeTraceCode(errorCode))
          setSafeAttr(span, 'nivaran.decisionSummary', sanitizeTraceSummary(
            decisionSummary ?? `Intake confirm -> ${outcome}${errorCode ? ` (${errorCode})` : ''}`,
          ))
          span.end()
        })
    },

    startRetrieval({ requestId, categoryId }) {
      let span: Span | undefined
      safeCall(() => {
        const attrs: Record<string, string> = {}
        const reqId = sanitizeTraceIdValue(requestId)
        if (reqId) attrs['langfuse.trace.metadata.requestId'] = reqId
        const cat = sanitizeTraceCode(categoryId)
        if (cat) attrs['nivaran.retrieval.categoryId'] = cat
        span = tracer.startSpan('retrieval.search', { attributes: attrs })
      })
      let ended = false
      return ({ retrievalMode, fallbackReason, evidenceIds, totalMatches, insufficientEvidence, model, dimensions }) =>
        safeCall(() => {
          if (!span || ended) return
          ended = true
          setSafeAttr(span, 'nivaran.retrieval.mode', sanitizeTraceCode(retrievalMode))
          setSafeAttr(span, 'nivaran.retrieval.fallbackReason', sanitizeTraceCode(fallbackReason))
          setSafeAttr(span, 'nivaran.retrieval.totalMatches', totalMatches)
          setSafeAttr(span, 'nivaran.retrieval.insufficientEvidence', insufficientEvidence)
          const safeIds = sanitizeTraceEvidenceIds(evidenceIds)
          if (safeIds.length > 0) span.setAttribute('nivaran.retrieval.evidenceIds', safeIds)
          setSafeAttr(span, 'nivaran.retrieval.model', sanitizeTraceCode(model))
          if (typeof dimensions === 'number' && Number.isInteger(dimensions) && dimensions > 0) {
            span.setAttribute('nivaran.retrieval.dimensions', dimensions)
          }
          setSafeAttr(span, 'nivaran.decisionSummary', sanitizeTraceSummary(
            `Retrieval ${retrievalMode} returned ${totalMatches} item(s)${fallbackReason ? ` (fallback: ${fallbackReason})` : ''}`,
          ))
          span.end()
        })
    },

    startAssignmentRun(params) {
      const handle = createRunSpanHandle('assignment.run', { ...params, workflow: 'ASSIGNMENT' })
      // Keep callable compatibility for any existing callers expecting `endSpan(result)`.
      const fn = (result: {
        outcome: AssignmentTraceOutcome
        policyVersion?: string | null
        reason?: string | null
        decisionSummary?: string | null
      }) => handle.end(result)
      return Object.assign(fn, handle)
    },

    startWorkflowRun(params) {
      return createRunSpanHandle('workflow.run', params)
    },

    shutdown: async () => {
      try {
        await provider.shutdown()
      } catch {
        // Never crash shutdown if Langfuse export fails or times out.
      }
    },
  }
}

export function createTracing(config: Settings): TraceBoundary | undefined {
  if (!config.TRACE_EXPORT || !config.LANGFUSE_PUBLIC_KEY || !config.LANGFUSE_SECRET_KEY) return
  return instrument(new LangfuseSpanProcessor({
    publicKey: config.LANGFUSE_PUBLIC_KEY,
    secretKey: config.LANGFUSE_SECRET_KEY,
    baseUrl: config.LANGFUSE_BASE_URL,
    environment: config.NODE_ENV,
    mediaUploadEnabled: false,
    timeout: 3,
    shouldExportSpan: ({ otelSpan }) =>
      otelSpan.instrumentationScope.name === 'nivaran.api' &&
      ALLOWED_SPAN_NAMES.has(otelSpan.name),
  }))
}
