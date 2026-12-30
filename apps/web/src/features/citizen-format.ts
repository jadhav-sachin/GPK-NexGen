/**
 * Unambiguous IST date/time formatting for citizen views.
 * Avoids US MM/DD/YYYY formatting and always uses Asia/Kolkata.
 */

const IST_TIME_ZONE = 'Asia/Kolkata'

function toLocaleTag(lang: string): string {
  if (lang.startsWith('hi')) return 'hi-IN'
  if (lang.startsWith('mr')) return 'mr-IN'
  return 'en-GB'
}

export function formatIstDate(iso: string, lang: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(toLocaleTag(lang), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: IST_TIME_ZONE,
  }).format(date)
}

export function formatIstDateTime(iso: string, lang: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const datePart = new Intl.DateTimeFormat(toLocaleTag(lang), {
    day: 'numeric',
    month: 'short',
    timeZone: IST_TIME_ZONE,
  }).format(date)
  const timePart = new Intl.DateTimeFormat(toLocaleTag(lang), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: IST_TIME_ZONE,
  }).format(date)
  return `${datePart} · ${timePart} IST`
}

const INTERNAL_POLICY_TITLE_RE =
  /^policy requires human review\b|unknown_jurisdiction|unknown_policy|failed_action/i

/**
 * Ensures citizens never see raw internal backend enum/policy strings as a grievance title.
 */
export function formatCitizenTitle(
  rawSummary: string | null | undefined,
  fallback: string,
  policyFallback: string,
): string {
  const trimmed = rawSummary?.trim()
  if (!trimmed) return fallback
  if (INTERNAL_POLICY_TITLE_RE.test(trimmed)) return policyFallback
  return trimmed
}

export function isInternalPolicySummary(rawSummary: string | null | undefined): boolean {
  return Boolean(rawSummary && INTERNAL_POLICY_TITLE_RE.test(rawSummary.trim()))
}

export function istDayKey(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'unknown'
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}
