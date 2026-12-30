import { once } from 'node:events'
import { expect, it } from 'vitest'
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { errorEnvelope, routes } from '@nivaran/contracts'
import { createApp } from '../../Backend/src/app.js'
import { instrument } from '../../Backend/src/ai/tracing/index.js'

async function request(app: ReturnType<typeof createApp>, path = String(routes.health.path)) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No test listener')
    const response = await fetch('http://127.0.0.1:' + address.port + path, {
      headers: { authorization: 'Bearer private-test-value', 'x-request-id': 'private-test-value' },
    })
    const body: unknown = await response.json()
    return { response, body }
  } finally {
    server.close()
  }
}

it('reports only liveness without a configured database', async () => {
  const { response, body } = await request(createApp())
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(routes.health.response.parse(body).data.status).toBe('live')
})

it('correlates a real local HTTP request with an allowlisted in-memory span', async () => {
  const exporter = new InMemorySpanExporter()
  const tracing = instrument(new SimpleSpanProcessor({ exporter }))
  try {
    const { response, body } = await request(createApp({ tracing, database: { check: async () => {} } }))
    expect(routes.health.response.parse(body).data.status).toBe('ready')
    const [span] = exporter.getFinishedSpans()
    expect(span?.name).toBe('api.health')
    expect(span?.attributes).toEqual({
      'langfuse.trace.metadata.requestId': response.headers.get('x-request-id'),
      'http.response.status_code': 200,
    })
    expect(JSON.stringify(span?.attributes)).not.toContain('private-test-value')
  } finally { await tracing.shutdown() }
})

it('returns a safe correlated 503 for a failed database probe', async () => {
  const { response, body } = await request(createApp({
    database: { check: async () => { throw new Error('private-test-value') } },
  }))
  expect(response.status).toBe(503)
  const { error } = errorEnvelope.parse(body)
  expect(error.code).toBe('DEPENDENCY_UNAVAILABLE')
  expect(error.requestId).toBe(response.headers.get('x-request-id'))
  expect(JSON.stringify(body)).not.toContain('private-test-value')
})

it.each([[routes.health.path + '?unknown=1', 400], [routes.grievances.path, 404]] as const)(
  'returns a contract error for %s', async (path, status) => {
    const { response, body } = await request(createApp(), path)
    expect(response.status).toBe(status)
    expect(errorEnvelope.safeParse(body).success).toBe(true)
  },
)

it('returns 503 DEPENDENCY_UNAVAILABLE instead of 404 on /api/v1/auth/* when auth is unconfigured', async () => {
  const { response, body } = await request(createApp(), routes.signUp.path)
  expect(response.status).toBe(503)
  const { error } = errorEnvelope.parse(body)
  expect(error.code).toBe('DEPENDENCY_UNAVAILABLE')
})
