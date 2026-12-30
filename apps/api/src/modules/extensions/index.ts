export { createSimulatedClock, type SimulatedClock } from './clock.js'
export { createTasksService, type TasksService } from './tasks-service.js'
export {
  createEscalationsService,
  DEFAULT_ESCALATION_WINDOWS_HOURS,
  type EscalationsService,
} from './escalations-service.js'
export { createInMemoryExtensionStore } from './store-memory.js'
export { createPgExtensionStore } from './store-pg.js'
export { createExtensionsRouter } from './router.js'
export type {
  ExtensionStore,
  ExtensionTx,
  StoredDepartmentTask,
  StoredEscalationEvent,
  StoredEscalationRecord,
  StoredTaskTransfer,
} from './types.js'
