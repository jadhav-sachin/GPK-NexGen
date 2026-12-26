import { createApp } from './app.js'
import { createTracing } from './ai/tracing/index.js'
import { loadSettings } from './config/env.js'
import { connectDatabase } from './lib/database.js'

function start() {
  const settings = loadSettings()
  const database = connectDatabase(settings)
  const tracing = createTracing(settings)
  const app = createApp({ database, tracing })
  const host = settings.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
  const server = app.listen(settings.PORT, host, error => {
    if (error) {
      console.error('API listener failed')
      process.exitCode = 1
      return
    }
    console.info('API listening on port', settings.PORT)
  })
  function shutdown() {
    server.close(() => {
      void Promise.allSettled([database?.close(), tracing?.shutdown()])
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

try {
  start()
} catch (error) {
  const message = error instanceof Error ? error.message : ''
  console.error(/^Invalid configuration: [A-Z_, ]+$/.test(message) ? message : 'API configuration failed')
  process.exitCode = 1
}
