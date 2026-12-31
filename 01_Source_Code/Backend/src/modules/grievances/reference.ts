import { randomBytes } from 'node:crypto'

export const DEFAULT_DISTRICT_TIMEZONE = 'Asia/Kolkata'
export const NEUTRAL_REFERENCE_CODE = 'GN'
export const MAX_REFERENCE_ATTEMPTS = 8

// 32 uppercase alphanumeric characters excluding visually confusing I, L, O, U.
export const REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * Stable unique registration prefix mapping to the actual department master
 * (`data/source/department_directory.csv`, D001–D020).
 * Protected/sensitive or unknown/unassigned cases ALWAYS use NEUTRAL_REFERENCE_CODE ('GN').
 */
export const DEPARTMENT_REFERENCE_CODES: Readonly<Record<string, string>> = Object.freeze({
  D001: 'PW', // Public Works Department
  D002: 'WS', // Water Supply Department
  D003: 'SN', // Sanitation Department
  D004: 'PH', // Public Health Department
  D005: 'EL', // Electricity Distribution Department
  D006: 'RV', // Revenue Department
  D007: 'RD', // Rural Development Department
  D008: 'MA', // Municipal Administration
  D009: 'WC', // Women and Child Development Department
  D010: 'SJ', // Social Justice Department
  D011: 'ED', // Education Department
  D012: 'TR', // Transport Department
  D013: 'AG', // Agriculture Department
  D014: 'AH', // Animal Husbandry Department
  D015: 'FS', // Food and Civil Supplies Department
  D016: 'PS', // Police / Public Safety Liaison
  D017: 'DW', // District Women Support Cell (sensitive cases always use GN)
  D018: 'CP', // District Child Protection Unit (sensitive cases always use GN)
  D019: 'DM', // Disaster Management Cell
  D020: 'GC', // District Grievance Coordination Cell
})

export const SHORT_REFERENCE_RE = /^[A-Z]{2,3}-\d{2}-[0-9A-HJKMNP-TV-Z]{6}$/
export const LEGACY_REFERENCE_RE = /^(?:GRV-[A-Z0-9]{6,12}|NV-[A-Z0-9-]+)$/
export const SUPPORTED_REFERENCE_RE = /^(?:[A-Z]{2,3}-\d{2}-[0-9A-HJKMNP-TV-Z]{6}|GRV-[A-Z0-9]{6,12}|NV-[A-Z0-9-]+)$/

export function validateDepartmentCodeMap(
  codes: Readonly<Record<string, string>> = DEPARTMENT_REFERENCE_CODES,
): { valid: boolean; duplicates: string[]; invalidCodes: string[] } {
  const seen = new Set<string>()
  const duplicates: string[] = []
  const invalidCodes: string[] = []
  for (const code of Object.values(codes)) {
    if (!/^[A-Z]{2,3}$/.test(code) || code === NEUTRAL_REFERENCE_CODE) {
      invalidCodes.push(code)
    }
    if (seen.has(code)) duplicates.push(code)
    seen.add(code)
  }
  return { valid: duplicates.length === 0 && invalidCodes.length === 0, duplicates, invalidCodes }
}

export function resolveReferencePrefix(input: {
  readonly departmentId: string | null | undefined
  readonly sensitive?: boolean | undefined
  readonly identityHiding?: boolean | undefined
}): string {
  // Never leak department identity for sensitive or identity-hiding grievances.
  if (input.sensitive || input.identityHiding) return NEUTRAL_REFERENCE_CODE
  if (!input.departmentId) return NEUTRAL_REFERENCE_CODE
  return DEPARTMENT_REFERENCE_CODES[input.departmentId] ?? NEUTRAL_REFERENCE_CODE
}

export function getRegistrationYear2Digit(
  isoTimestamp: string,
  timeZone: string = DEFAULT_DISTRICT_TIMEZONE,
): string {
  const parsed = new Date(isoTimestamp)
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed
  const parts = new Intl.DateTimeFormat('en-GB', {
    year: '2-digit',
    timeZone,
  }).formatToParts(date)
  return parts.find(p => p.type === 'year')?.value ?? String(date.getUTCFullYear()).slice(-2)
}

export function randomReferenceSuffix(length = 6): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += REFERENCE_ALPHABET[bytes[i]! % REFERENCE_ALPHABET.length]!
  }
  return out
}

export function generateGrievanceReference(input: {
  readonly departmentId: string | null | undefined
  readonly sensitive?: boolean | undefined
  readonly identityHiding?: boolean | undefined
  readonly submittedAt: string
  readonly timeZone?: string | undefined
  readonly suffixGenerator?: (() => string) | undefined
}): string {
  const prefix = resolveReferencePrefix(input)
  const yy = getRegistrationYear2Digit(input.submittedAt, input.timeZone ?? DEFAULT_DISTRICT_TIMEZONE)
  const suffix = input.suffixGenerator ? input.suffixGenerator() : randomReferenceSuffix(6)
  return `${prefix}-${yy}-${suffix}`
}

export function isReferenceUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const rec = error as { code?: unknown; constraint?: unknown; message?: unknown }
  if (rec.code === '23505') {
    const constraint = typeof rec.constraint === 'string' ? rec.constraint.toLowerCase() : ''
    const message = typeof rec.message === 'string' ? rec.message.toLowerCase() : ''
    return constraint.includes('reference') || message.includes('reference')
  }
  return false
}
