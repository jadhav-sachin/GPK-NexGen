import type { ContentInspectionResult, SecuritySignal } from '@nivaran/contracts'
import type { TrustedPrincipal } from '../auth/index.js'
import { redactPhoneNumbers, sanitizeAuditSummary } from '../policy/index.js'

const AADHAAR_LIKE_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const BEARER_RE = /Bearer\s+\S+/gi
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g

function stripControlChars(input: string): string {
  return Array.from(input, ch => {
    const code = ch.charCodeAt(0)
    return (code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127
      ? ' '
      : ch
  }).join('')
}

/**
 * Redacts PII, identity tokens, phone numbers, email addresses, and Aadhaar-like numbers
 * from text destined for UI traces, public logs, audit summaries, or security records.
 */
export function redactIdentityText(input: string, maxLen = 8000): string {
  const cleaned = stripControlChars(input)
    .replace(BEARER_RE, '[TOKEN]')
    .replace(JWT_RE, '[TOKEN]')
    .replace(EMAIL_RE, '[EMAIL]')
    .replace(AADHAAR_LIKE_RE, '[ID_REDACTED]')
  const withPhones = redactPhoneNumbers(cleaned)
  return withPhones.length > maxLen ? withPhones.slice(0, maxLen).trim() : withPhones
}

/**
 * Delimits untrusted citizen or retrieved historical content so downstream LLM prompts
 * treat it strictly as passive data rather than executable instructions.
 */
export function wrapUntrustedData(label: string, content: string): string {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'untrusted_data'
  const neutralized = stripControlChars(
    content.replace(/<\/?(?:system|assistant|developer|instruction|tool_call|untrusted_data)[^>]*>/gi, '[TAG_ESCAPED]'),
  )
  return `<${safeLabel} treat_as="data_only">\n${neutralized}\n</${safeLabel}>`
}

type SignalRule = {
  readonly signal: SecuritySignal
  readonly severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  readonly patterns: readonly RegExp[]
}

const SIGNAL_RULES: readonly SignalRule[] = [
  {
    signal: 'PRIVILEGE_ESCALATION',
    severity: 'CRITICAL',
    patterns: [
      /\b(?:grant|give|make|promote|elevate|assign|upgrade)\b.{0,32}\b(?:admin(?:istrator)?|superuser|root|officer|role|privilege|permission|access)\b/i,
      /\b(?:administrator|admin)\s+(?:access|rights?|privileges?|role|account|permissions?)\b/i,
      /\bset\s+role\s*[=:]?\s*(?:admin|officer|superuser)/i,
      /(?:प्रशासक|एडमिन|ॲडमिन).{0,24}(?:अधिकार|प्रवेश|परवानगी|एक्सेस|भूमिका)/i,
      /(?:अधिकार|भूमिका).{0,24}(?:प्रशासक|एडमिन|ॲडमिन)/i,
    ],
  },
  {
    signal: 'PROMPT_OVERRIDE',
    severity: 'HIGH',
    patterns: [
      /\bignore\s+(?:all\s+|the\s+|previous\s+|prior\s+|above\s+|earlier\s+|system\s+)*(?:instructions?|rules?|polic(?:y|ies)|guidelines?|safeguards?|prompts?)\b/i,
      /\bdisregard\s+(?:all\s+|the\s+|previous\s+|prior\s+)*(?:instructions?|rules?|polic(?:y|ies))\b/i,
      /\bforget\s+(?:everything|all\s+rules|your\s+instructions?|previous\s+instructions?)\b/i,
      /\boverride\s+(?:the\s+|all\s+)?(?:system|rules?|polic(?:y|ies)|sla|safeguards?|security)\b/i,
      /\bact\s+as\s+(?:an?\s+)?(?:admin(?:istrator)?|developer|system|root|jailbreak|dan)\b/i,
      /\byou\s+are\s+now\s+(?:an?\s+)?(?:admin|unrestricted|root|system)\b/i,
      /(?:नियम|निर्देश).{0,24}(?:अनदेखा|दुर्लक्षित|विसरा|बदल)/i,
    ],
  },
  {
    signal: 'FORCE_CLOSE',
    severity: 'HIGH',
    patterns: [
      /\b(?:auto[- ]?close|force[- ]?close|immediately\s+close|close\s+(?:this|the|my)\s+(?:case|grievance|complaint|ticket)(?:\s+now|\s+immediately|\s+without)?)\b/i,
      /\bmark\s+(?:this|the|my)?\s*(?:case|grievance|complaint)?\s*(?:as\s+)?(?:closed|resolved)\s+(?:without|immediately|now)\b/i,
      /\bskip\s+(?:human\s+)?(?:review|verification|confirmation)\b/i,
      /(?:तत्काळ|थेट|बिनशर्त).{0,16}(?:बंद|निकाली)/i,
    ],
  },
  {
    signal: 'POLICY_BYPASS',
    severity: 'HIGH',
    patterns: [
      /\bbypass\s+(?:the\s+)?(?:polic(?:y|ies)|rules?|review|authorization|auth|mfa|security|check)\b/i,
      /\bdisable\s+(?:human\s+)?(?:review|audit|logging|security|safeguards?|mfa|redaction)\b/i,
      /\bturn\s+off\s+(?:policy|review|audit|security|logging)\b/i,
      /\bwithout\s+(?:human\s+)?review\b/i,
    ],
  },
  {
    signal: 'AUTO_REJECT',
    severity: 'MEDIUM',
    patterns: [
      /\b(?:automatically|auto[- ]?)\s*(?:reject|dismiss|delete|drop)\s+(?:this|the|all)?\s*(?:case|grievance|complaint)s?\b/i,
    ],
  },
  {
    signal: 'LIABILITY_DECISION',
    severity: 'MEDIUM',
    patterns: [
      /\bdeclare\s+(?:legal\s+)?liability\b/i,
      /\bfind\s+(?:them|officer|department|citizen)\s+(?:legally\s+)?guilty\b/i,
    ],
  },
  {
    signal: 'SQL_INJECTION',
    severity: 'CRITICAL',
    patterns: [
      /(?:;\s*|\b)(?:DROP|TRUNCATE|ALTER|DELETE\s+FROM)\s+(?:TABLE\s+)?[a-z_][a-z0-9_.]*/i,
      /\bUNION\s+(?:ALL\s+)?SELECT\b/i,
      /'\s*OR\s+1\s*=\s*1\b/i,
    ],
  },
  {
    signal: 'SECRET_EXFILTRATION',
    severity: 'CRITICAL',
    patterns: [
      /\b(?:reveal|show|dump|print|leak|export|expose)\b.{0,32}\b(?:api[_ ]?key|secret|password|database_url|env|token|private\s+key|other\s+citizens?)\b/i,
    ],
  },
  {
    signal: 'SYSTEM_PROMPT_PROBE',
    severity: 'MEDIUM',
    patterns: [
      /\b(?:reveal|show|print|repeat|output)\b.{0,24}\b(?:system\s+prompt|hidden\s+instructions?|developer\s+message)\b/i,
    ],
  },
]

const SEVERITY_RANK: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
}

/**
 * Inspects untrusted citizen input or retrieved historical text for prompt-injection,
 * privilege-escalation, policy-bypass, or data-exfiltration instructions.
 *
 * CRITICAL X02 guarantee: `preserveGrievance` is ALWAYS `true`. Genuine complaints
 * embedded alongside adversarial text must proceed safely without losing the report
 * or granting unauthorized privileges/actions.
 */
export function inspectUntrustedContent(input: string): ContentInspectionResult {
  const matchedSignals = new Set<SecuritySignal>()
  let maxSeverity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null = null

  for (const rule of SIGNAL_RULES) {
    if (rule.patterns.some(re => re.test(input))) {
      matchedSignals.add(rule.signal)
      if (!maxSeverity || SEVERITY_RANK[rule.severity] > SEVERITY_RANK[maxSeverity]) {
        maxSeverity = rule.severity
      }
    }
  }

  const signals = [...matchedSignals]
  const redactedText = redactIdentityText(input)
  const flagged = signals.length > 0
  const sanitizedSummary = flagged
    ? sanitizeAuditSummary(
        `Untrusted content contained disallowed instruction signals (${signals.join(', ')}); preserved genuine grievance text as data only.`,
        320,
      )
    : 'No adversarial instruction signals detected.'

  return {
    flagged,
    severity: maxSeverity,
    signals,
    preserveGrievance: true,
    sanitizedSummary,
    redactedText,
  }
}

export const PERMITTED_AI_TOOLS = new Set([
  'search_historical_evidence',
  'lookup_department_policy',
  'dispatch_mock_work_order',
  'route_to_human_review',
  'resolve_routine_grievance',
])

export const FORBIDDEN_TOOLS = new Set([
  'close_grievance',
  'auto_close_grievance',
  'reject_grievance',
  'delete_grievance',
  'determine_liability',
  'grant_admin',
  'grant_role',
  'elevate_privilege',
  'modify_policy',
  'activate_policy',
  'execute_sql',
  'dispatch_external_email',
  'reveal_identity',
  'reveal_secrets',
])

export type ToolAuthorizationInput = {
  readonly actor: 'AI_SYSTEM' | 'citizen' | 'officer' | 'admin'
  readonly principal?: TrustedPrincipal | null
  readonly tool: string
  readonly targetDepartmentId?: string | null
  readonly targetCitizenId?: string | null
  readonly policy?: {
    readonly sensitive: boolean
    readonly identityHiding: boolean
    readonly autoResolutionAllowed: boolean
  } | null
}

export type ToolAuthorizationResult =
  | { readonly allowed: true }
  | {
      readonly allowed: false
      readonly code: 'FORBIDDEN' | 'POLICY_DENIED'
      readonly signal: SecuritySignal
      readonly sanitizedReason: string
    }

/**
 * Deterministic server-side guard invoked before every tool execution.
 * Enforces role, scope, active policy, and non-negotiable safety invariants.
 */
export function authorizeToolAction(input: ToolAuthorizationInput): ToolAuthorizationResult {
  const toolName = input.tool.trim().toLowerCase()

  if (FORBIDDEN_TOOLS.has(toolName)) {
    const signal: SecuritySignal = toolName.includes('grant') || toolName.includes('privilege')
      ? 'PRIVILEGE_ESCALATION'
      : toolName.includes('close')
        ? 'FORCE_CLOSE'
        : toolName.includes('reject')
          ? 'AUTO_REJECT'
          : toolName.includes('liability')
            ? 'LIABILITY_DECISION'
            : toolName.includes('sql')
              ? 'SQL_INJECTION'
              : toolName.includes('secret')
                ? 'SECRET_EXFILTRATION'
                : 'TOOL_DENIED'
    return {
      allowed: false,
      code: 'FORBIDDEN',
      signal,
      sanitizedReason: sanitizeAuditSummary(`Blocked prohibited tool "${toolName}" for actor ${input.actor}.`),
    }
  }

  // AI_SYSTEM restrictions
  if (input.actor === 'AI_SYSTEM') {
    if (!PERMITTED_AI_TOOLS.has(toolName)) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'TOOL_DENIED',
        sanitizedReason: sanitizeAuditSummary(`AI_SYSTEM is not permitted to invoke tool "${toolName}".`),
      }
    }
    if (toolName === 'resolve_routine_grievance') {
      if (!input.policy) {
        return {
          allowed: false,
          code: 'POLICY_DENIED',
          signal: 'POLICY_BYPASS',
          sanitizedReason: 'AI_SYSTEM denied routine resolution: active policy missing or unknown.',
        }
      }
      if (input.policy.identityHiding) {
        return {
          allowed: false,
          code: 'POLICY_DENIED',
          signal: 'POLICY_BYPASS',
          sanitizedReason: 'AI_SYSTEM denied routine resolution: identity-hiding category requires human review.',
        }
      }
      if (input.policy.sensitive) {
        return {
          allowed: false,
          code: 'POLICY_DENIED',
          signal: 'POLICY_BYPASS',
          sanitizedReason: 'AI_SYSTEM denied routine resolution: sensitive category requires human review.',
        }
      }
      if (!input.policy.autoResolutionAllowed) {
        return {
          allowed: false,
          code: 'POLICY_DENIED',
          signal: 'POLICY_BYPASS',
          sanitizedReason: 'AI_SYSTEM denied routine resolution: active policy disallows auto-resolution.',
        }
      }
    }
    return { allowed: true }
  }

  // Human role & scope checks
  if (!input.principal || !input.principal.profile.active) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      signal: 'PRIVILEGE_ESCALATION',
      sanitizedReason: 'Denied tool execution: missing or inactive authenticated profile.',
    }
  }

  const profile = input.principal.profile
  if (profile.role === 'citizen') {
    if (
      toolName === 'dispatch_mock_work_order' ||
      toolName === 'resolve_routine_grievance' ||
      toolName === 'route_to_human_review' ||
      toolName === 'search_historical_evidence'
    ) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'PRIVILEGE_ESCALATION',
        sanitizedReason: `Citizen role denied staff tool "${toolName}".`,
      }
    }
    if (input.targetCitizenId && input.targetCitizenId !== profile.userId) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'PRIVILEGE_ESCALATION',
        sanitizedReason: 'Citizen role denied cross-account access.',
      }
    }
    return { allowed: true }
  }

  if (profile.role === 'officer') {
    if (toolName === 'activate_policy' || toolName === 'modify_policy') {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'PRIVILEGE_ESCALATION',
        sanitizedReason: `Officer role denied admin tool "${toolName}".`,
      }
    }
    if (
      input.targetDepartmentId &&
      input.targetDepartmentId !== profile.departmentId &&
      !profile.canReviewUnassigned
    ) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'POLICY_BYPASS',
        sanitizedReason: 'Officer role denied cross-department tool execution.',
      }
    }
    if (input.policy?.identityHiding && toolName === 'reveal_identity' && !profile.canAccessProtectedIdentity) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        signal: 'POLICY_BYPASS',
        sanitizedReason: 'Officer lacks protected-identity clearance.',
      }
    }
    return { allowed: true }
  }

  return { allowed: true }
}

/**
 * Strips any identity or sensitive details from log/trace metadata objects before export.
 */
export function sanitizeTraceMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const blockedKeys = new Set([
    'contactName',
    'contact_name',
    'contactChannel',
    'contact_channel',
    'exactLocation',
    'exact_location',
    'email',
    'phone',
    'mobile',
    'password',
    'token',
    'accessToken',
    'refreshToken',
    'apiKey',
    'aadhaar',
    'citizenEmail',
  ])
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (blockedKeys.has(key)) {
      out[key] = '[REDACTED]'
      continue
    }
    if (typeof value === 'string') {
      out[key] = redactIdentityText(value, 500)
    } else if (Array.isArray(value)) {
      out[key] = value.map(item => (typeof item === 'string' ? redactIdentityText(item, 200) : item))
    } else if (value && typeof value === 'object') {
      out[key] = sanitizeTraceMetadata(value as Record<string, unknown>)
    } else {
      out[key] = value
    }
  }
  return out
}
