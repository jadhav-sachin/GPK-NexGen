export { createNotificationsRouter } from './router.js'
export {
  buildSafeDeepLink,
  escapeHtml,
  normalizeEmailLocale,
  renderTransactionalEmail,
  sanitizeHeaderValue,
  type EmailEventKind,
  type EmailTemplateInput,
  type RenderedEmail,
} from './email-templates.js'
export {
  buildEmailDeliveryKey,
  computeRetryBackoffMs,
  createEmailAdapterFromEnv,
  createEmailOutbox,
  createResendEmailAdapter,
  createSimulatedEmailAdapter,
  type EmailDeliveryAdapter,
  type EmailDeliveryStatus,
  type EmailOutboxEntry,
  type EmailSendRequest,
  type EmailSendResult,
} from './email-adapter.js'
export { createPgEmailOutbox } from './email-outbox-pg.js'
