import { errorEnvelope, routes, type HealthResponse } from '@nivaran/contracts'

type HealthResult =
  | { ok: true, data: HealthResponse['data'] }
  | { ok: false, requestId?: string | undefined }

export async function checkHealth(signal: AbortSignal): Promise<HealthResult> {
  const route = routes.health
  try {
    const response = await fetch(route.path, {
      method: route.method, cache: 'no-store', credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    const body: unknown = await response.json()
    if (response.status === route.status) {
      const parsed = route.response.safeParse(body)
      if (parsed.success) return { ok: true, data: parsed.data.data }
    }
    const failure = errorEnvelope.safeParse(body)
    return { ok: false, requestId: failure.data?.error.requestId }
  } catch {
    return { ok: false }
  }
}
