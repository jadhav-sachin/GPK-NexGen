import { createClient } from '@supabase/supabase-js'
import { createAuthService, createPgProfileRepository, createSupabaseAuthGateway } from './modules/auth/index.js'
import { createApp } from './app.js'
import { createTracing } from './ai/tracing/index.js'
import { loadSettings } from './config/env.js'
import { connectDatabase } from './lib/database.js'

function start() {
  const settings = loadSettings()
  const database = connectDatabase(settings)
  const tracing = createTracing(settings)
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, AUTH_RECOVERY_EMAIL: email } = settings
  const auth = url && key && database ? createAuthService({
    supabaseUrl: url, webOrigin: settings.WEB_ORIGIN, profiles: createPgProfileRepository(database.pool),
    allowedRecoveryEmails: new Set(email ? [email] : []),
    gateway: createSupabaseAuthGateway(() => createClient(url, key, { auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    } }), url, key),
  }) : undefined
  const app = createApp({ database, tracing, auth })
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
