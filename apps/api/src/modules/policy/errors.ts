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
