import { createHash } from 'node:crypto'
import type { Response } from 'express'
import { errorEnvelope, errorStatus, type ErrorCode } from '@nivaran/contracts'

export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }
}

export function sendDomainError(res: Response, code: ErrorCode, message: string) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error: { code, message, requestId } }))
}

export function handleDomainError(res: Response, error: unknown, fallback = 'Operation failed') {
  if (error instanceof DomainError) {
    return sendDomainError(res, error.code, error.message)
  }
  return sendDomainError(res, 'INTERNAL', fallback)
}

export function parseQueryObject(query: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue
    if (key === 'limit') {
      out[key] = typeof value === 'string' ? Number(value) : value
    } else {
      out[key] = value
    }
  }
  return out
}

export function hashRequestPayload(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex')
}

const PHONE_OR_DATE_RE =
  /(\b\d{4}[-/]\d{2}[-/]\d{2}\b)|((?<![A-Za-z0-9_-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?|\d{2,5}[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}(?![A-Za-z0-9_-]))/g

export function redactPhoneNumbers(value: string): string {
  return value.replace(PHONE_OR_DATE_RE, (full, dateMatch?: string) => {
    if (dateMatch) return full
    const digits = full.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) return full
    return '[PHONE]'
  })
}

export function sanitizeAuditSummary(input: string, maxLen = 240): string {
  const withoutControls = Array.from(input, ch => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : ch
  }).join('')
  const withEmailsRedacted = withoutControls
    .replace(/Bearer\s+\S+/gi, '[TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[TOKEN]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
  const redacted = redactPhoneNumbers(withEmailsRedacted)
    .replace(/\s+/g, ' ')
    .trim()
  const safe = redacted.length > maxLen ? redacted.slice(0, maxLen).trim() : redacted
  return safe || 'Operation recorded'
}

export function requestIdOf(res: { locals: Record<string, unknown> }): string {
  return typeof res.locals.requestId === 'string' ? res.locals.requestId : '00000000-0000-4000-8000-000000000000'
}

export function encodeTimeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify({ at, id }), 'utf8').toString('base64url')
}

export function decodeTimeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof (parsed as { at?: unknown }).at === 'string' &&
      typeof (parsed as { id?: unknown }).id === 'string'
    ) {
      return parsed as { at: string; id: string }
    }
    return null
  } catch {
    return null
  }
}
