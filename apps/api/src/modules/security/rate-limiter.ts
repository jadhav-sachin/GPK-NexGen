import type { Request, RequestHandler, Response } from 'express'
import { errorEnvelope, errorStatus } from '@nivaran/contracts'

export type RateLimitConfig = {
  readonly name: string
  readonly windowMs: number
  readonly maxRequests: number
  readonly maxKeys?: number
  readonly keyGenerator?: (req: Request, res: Response) => string
  readonly now?: () => number
}

export type RateLimitCheck = {
  readonly allowed: boolean
  readonly remaining: number
  readonly retryAfterSeconds: number
}

type Bucket = {
  timestamps: number[]
  lastSeen: number
}

/**
 * Memory-bounded sliding-window rate limiter.
 * Enforces a hard upper bound on tracked keys so key-flooding cannot exhaust heap memory.
 */
export function createBoundedRateLimiter(config: RateLimitConfig) {
  const maxKeys = Math.max(16, config.maxKeys ?? 2000)
  const windowMs = Math.max(1000, config.windowMs)
  const maxRequests = Math.max(1, config.maxRequests)
  const now = config.now ?? (() => Date.now())
  const buckets = new Map<string, Bucket>()

  function prune(currentTime: number) {
    const cutoff = currentTime - windowMs
    for (const [key, bucket] of buckets) {
      if (bucket.lastSeen <= cutoff) {
        buckets.delete(key)
      }
    }
    while (buckets.size >= maxKeys) {
      const oldestKey = buckets.keys().next().value
      if (oldestKey === undefined) break
      buckets.delete(oldestKey)
    }
  }

  function check(rawKey: string): RateLimitCheck {
    const currentTime = now()
    const cutoff = currentTime - windowMs
    const key = rawKey.slice(0, 128) || 'unknown'

    let bucket = buckets.get(key)
    if (!bucket) {
      if (buckets.size >= maxKeys) {
        prune(currentTime)
      }
      bucket = { timestamps: [], lastSeen: currentTime }
      buckets.set(key, bucket)
    } else {
      // Refresh LRU insertion order.
      buckets.delete(key)
      buckets.set(key, bucket)
    }

    bucket.timestamps = bucket.timestamps.filter(ts => ts > cutoff)
    bucket.lastSeen = currentTime

    if (bucket.timestamps.length >= maxRequests) {
      const earliest = bucket.timestamps[0] ?? currentTime
      const retryAfterMs = Math.max(1000, earliest + windowMs - currentTime)
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      }
    }

    bucket.timestamps.push(currentTime)
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - bucket.timestamps.length),
      retryAfterSeconds: 0,
    }
  }

  function middleware(
    onDenied?: (req: Request, res: Response, retryAfterSeconds: number) => void,
  ): RequestHandler {
    return (req, res, next) => {
      const key = config.keyGenerator
        ? config.keyGenerator(req, res)
        : defaultClientKey(req, res)
      const result = check(key)
      res.set('X-RateLimit-Limit', String(maxRequests))
      res.set('X-RateLimit-Remaining', String(result.remaining))
      if (!result.allowed) {
        res.set('Retry-After', String(result.retryAfterSeconds))
        onDenied?.(req, res, result.retryAfterSeconds)
        const requestId =
          typeof res.locals.requestId === 'string' && res.locals.requestId
            ? res.locals.requestId
            : '00000000-0000-4000-8000-000000000000'
        res.status(errorStatus.RATE_LIMITED).json(
          errorEnvelope.parse({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests. Please wait and try again.',
              requestId,
              details: { retryAfterSeconds: result.retryAfterSeconds },
            },
          }),
        )
        return
      }
      next()
    }
  }

  return {
    name: config.name,
    check,
    middleware,
    size: () => buckets.size,
    reset: () => buckets.clear(),
  }
}

export function defaultClientKey(req: Request, res: Response): string {
  const principal = res.locals.principal as { profile?: { userId?: string } } | undefined
  if (principal?.profile?.userId) return `user:${principal.profile.userId}`
  const ip = typeof req.ip === 'string' && req.ip ? req.ip : req.socket?.remoteAddress ?? 'unknown'
  return `ip:${ip}`
}

export function createDefaultRateLimiters() {
  return {
    auth: createBoundedRateLimiter({
      name: 'auth',
      windowMs: 60_000,
      maxRequests: 20,
      maxKeys: 2000,
    }),
    messages: createBoundedRateLimiter({
      name: 'conversation_messages',
      windowMs: 60_000,
      maxRequests: 30,
      maxKeys: 2000,
    }),
    history: createBoundedRateLimiter({
      name: 'history_search',
      windowMs: 60_000,
      maxRequests: 30,
      maxKeys: 2000,
    }),
  }
}
