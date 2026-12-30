import * as auth from './auth.js'
import { z } from 'zod'
import { healthResponse, id, mutation, page, pagination, success } from './common.js'
import { categoryPolicy, department } from './policy.js'
import * as intake from './intake.js'
import * as cases from './grievances.js'
import { workOrder, workOrderRequest } from './dispatch.js'
import { evidence, historyQuery } from './evidence.js'
import { incident, membershipDecision } from './incidents.js'
import { slaAlert, priorityAssessment, priorityOverride } from './sla.js'
import { notification } from './notifications.js'
import { auditEvent, run, runEvents } from './runs.js'
import { analyticWindow, overview } from './analytics.js'
import { answer, question } from './copilot.js'
import * as extensions from './extensions.js'
import * as fieldVerification from './field-verification.js'
import * as hotspots from './hotspots.js'
import * as silentCitizens from './silent-citizens.js'
import * as admin from './admin.js'

export const apiPrefix = '/api/v1'
export const pathParams = z.strictObject({ id })
export const memberParams = pathParams.extend({ grievanceId: id })
const empty = z.strictObject({})

function route<const M extends 'GET' | 'POST' | 'PATCH', const P extends string,
  I extends z.ZodType, O extends z.ZodType>(
  method: M, path: P, input: I, response: O, status = 200,
) {
  const params = path.includes(':grievanceId') ? memberParams : path.includes(':id') ? pathParams : empty
  return { method, path: `${apiPrefix}${path}`, params, input, response, status } as const
}

// Declaration order is registration order. Only health is mounted by the foundation.
export const routes = {
  authSession: route('GET', '/auth/session', empty, success(auth.session)),
  authProfile: route('GET', '/auth/profile', empty, success(auth.citizenProfileDetails)),
  updateProfile: route('PATCH', '/auth/profile', auth.updateProfileBody, success(auth.citizenProfileDetails)),
  changePassword: route('POST', '/auth/password', auth.changePasswordBody, z.undefined(), 204),
  signUp: { ...route('POST', '/auth/sign-up', auth.signUpBody, success(auth.signedUp), 201), confirmationStatus: 202 },
  signIn: route('POST', '/auth/sign-in', auth.signInBody, success(auth.signedIn)),
  signOut: route('POST', '/auth/sign-out', empty, z.undefined(), 204),
  recover: route('POST', '/auth/recover', auth.recoverBody, success(z.strictObject({ accepted: z.literal(true) }))),
  resetPassword: route('POST', '/auth/reset-password', auth.resetBody, z.undefined(), 204),
  health: route('GET', '/health', empty, healthResponse),
  categories: route('GET', '/categories', pagination, page(categoryPolicy)),
  departments: route('GET', '/departments', pagination, page(department)),
  conversations: route('POST', '/conversations', intake.startConversation, success(intake.conversation)),
  listConversations: route('GET', '/conversations', pagination, page(intake.conversationSummary)),
  conversation: route('GET', '/conversations/:id', empty, success(intake.conversationState)),
  messages: route('POST', '/conversations/:id/messages', intake.message, success(intake.draftReply)),
  editDraft: route('PATCH', '/conversations/:id/draft', intake.editDraft, success(intake.draftReply)),
  confirm: route('POST', '/conversations/:id/confirm', intake.confirmDraft, success(intake.submission), 202),
  grievances: route('GET', '/grievances', cases.grievanceQuery, page(cases.grievance)),
  grievance: route('GET', '/grievances/:id', empty, success(cases.grievanceDetail)),
  timeline: route('GET', '/grievances/:id/events', pagination, page(cases.grievanceEvent)),
  feedback: route('POST', '/grievances/:id/feedback', cases.feedback, success(cases.grievance)),
  reviews: route('GET', '/reviews', pagination, page(cases.review)),
  decide: route('POST', '/reviews/:id/decision', cases.reviewDecision, success(cases.review)),
  assign: route('POST', '/grievances/:id/assign', cases.assignment, success(cases.grievance)),
  order: route('POST', '/grievances/:id/work-orders', workOrderRequest, success(workOrder)),
  resolve: route('POST', '/grievances/:id/resolve', cases.resolution, success(cases.grievanceDetail)),
  close: route('POST', '/grievances/:id/close', cases.closure, success(cases.grievance)),
  history: route('GET', '/history/search', historyQuery, page(evidence)),
  incidents: route('GET', '/incidents', pagination, page(incident)),
  member: route('POST', '/incidents/:id/members/:grievanceId/decision', membershipDecision, success(incident)),
  alerts: route('GET', '/sla-alerts', pagination, page(slaAlert)),
  acknowledge: route('POST', '/sla-alerts/:id/acknowledge', mutation, success(slaAlert)),
  notifications: route('GET', '/notifications', pagination, page(notification)),
  read: route('POST', '/notifications/:id/read', mutation, success(notification)),
  analytics: route('GET', '/analytics', analyticWindow, success(overview)),
  runs: route('GET', '/runs', pagination, page(run)),
  run: route('GET', '/runs/:id', empty, success(run)),
  runEvents: route('GET', '/runs/:id/events', pagination, success(runEvents)),
  audit: route('GET', '/audit-logs', pagination, page(auditEvent)),
  copilot: route('POST', '/copilot/messages', question, success(answer)),
  tasks: route('GET', '/grievances/:id/tasks', empty, success(z.array(extensions.departmentTask))),
  createTask: route('POST', '/grievances/:id/tasks', extensions.createDepartmentTask, success(extensions.departmentTask), 201),
  updateTaskStatus: route('POST', '/tasks/:id/status', extensions.updateDepartmentTaskStatus, success(extensions.departmentTask)),
  transferTask: route('POST', '/tasks/:id/transfer', extensions.transferDepartmentTask, success(extensions.departmentTask)),
  grievanceEscalation: route('GET', '/grievances/:id/escalation', empty, success(extensions.escalationState)),
  checkEscalation: route('POST', '/grievances/:id/escalation/check', extensions.checkEscalationRequest, success(extensions.escalationState)),
  slaClock: route('GET', '/sla/clock', empty, success(extensions.simulatedClockState)),
  advanceSlaClock: route('POST', '/sla/clock', extensions.advanceClockRequest, success(extensions.simulatedClockState)),
  grievancePriority: route('GET', '/grievances/:id/priority', empty, success(priorityAssessment)),
  overrideGrievancePriority: route('POST', '/grievances/:id/priority/override', priorityOverride, success(extensions.priorityOverrideResult)),
  grievanceWorkOrders: route('GET', '/grievances/:id/work-orders', empty, success(z.array(extensions.workOrderHistoryItem))),
  fieldEvidenceList: route('GET', '/grievances/:id/field-evidence', empty, success(z.array(fieldVerification.fieldVerificationRecord))),
  submitFieldEvidence: route('POST', '/grievances/:id/field-evidence', fieldVerification.submitFieldEvidenceInput, success(fieldVerification.fieldVerificationRecord), 201),
  reviewFieldEvidence: route('POST', '/grievances/:id/field-evidence/review', fieldVerification.reviewFieldEvidenceInput, success(fieldVerification.fieldVerificationRecord)),
  hotspots: route('GET', '/incidents/hotspots', pagination, page(hotspots.recurringHotspot)),
  analyzeHotspots: route('POST', '/incidents/hotspots/analyze', hotspots.analyzeHotspotsInput, success(z.array(hotspots.recurringHotspot))),
  reviewHotspotRecommendation: route('POST', '/incidents/hotspots/recommendations/:id/decision', hotspots.reviewRecommendationInput, success(hotspots.preventiveRecommendation)),
  silentReminders: route('GET', '/silent-citizens/reminders', pagination, page(silentCitizens.silentReminder)),
  scanSilentCitizens: route('POST', '/silent-citizens/scan', silentCitizens.scanSilentCitizensInput, success(silentCitizens.scanSilentCitizensResult)),
  adminEmployees: route('GET', '/admin/employees', admin.employeesQuery, success(z.array(admin.employeeRecord))),
  adminProvisionEmployee: route('POST', '/admin/employees', admin.provisionEmployeeInput, success(admin.employeeRecord), 201),
  adminUpdateEmployee: route('PATCH', '/admin/employees/:userId', admin.updateEmployeeInput, success(admin.employeeRecord)),
  adminDepartments: route('GET', '/admin/departments', empty, success(z.array(admin.departmentOverviewRecord))),
} as const

export type RouteName = keyof typeof routes
export type RouteInput<N extends RouteName> = z.input<(typeof routes)[N]['input']>
export type RouteResponse<N extends RouteName> = z.output<(typeof routes)[N]['response']>
