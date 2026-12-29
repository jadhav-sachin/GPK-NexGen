import * as auth from './auth.js'
import { z } from 'zod'
import { healthResponse, id, mutation, page, pagination, success } from './common.js'
import { categoryPolicy, department } from './policy.js'
import * as intake from './intake.js'
import * as cases from './grievances.js'
import { workOrder, workOrderRequest } from './dispatch.js'
import { evidence, historyQuery } from './evidence.js'
import { incident, membershipDecision } from './incidents.js'
import { slaAlert } from './sla.js'
import { notification } from './notifications.js'
import { auditEvent, run, runEvents } from './runs.js'
import { analyticWindow, overview } from './analytics.js'
import { answer, question } from './copilot.js'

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
  signUp: { ...route('POST', '/auth/sign-up', auth.signUpBody, success(auth.signedUp), 201), confirmationStatus: 202 },
  signUpSendOtp: route('POST', '/auth/sign-up/send-otp', auth.signUpStartBody, success(auth.otpSent)),
  signUpVerifyOtp: route('POST', '/auth/sign-up/verify-otp', auth.signUpVerifyOtpBody, success(auth.otpVerified)),
  signUpComplete: route('POST', '/auth/sign-up/complete', auth.signUpCompleteBody, success(auth.signedIn), 201),
  signIn: route('POST', '/auth/sign-in', auth.signInBody, success(auth.signedIn)),
  signOut: route('POST', '/auth/sign-out', empty, z.undefined(), 204),
  recover: route('POST', '/auth/recover', auth.recoverBody, success(auth.recoverAccepted)),
  recoverVerifyOtp: route('POST', '/auth/recover/verify-otp', auth.recoverVerifyOtpBody, success(auth.otpVerified)),
  resetPassword: route('POST', '/auth/reset-password', auth.resetBody, z.undefined(), 204),
  health: route('GET', '/health', empty, healthResponse),
  categories: route('GET', '/categories', pagination, page(categoryPolicy)),
  departments: route('GET', '/departments', pagination, page(department)),
  conversations: route('POST', '/conversations', intake.startConversation, success(intake.conversation)),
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
} as const

export type RouteName = keyof typeof routes
export type RouteInput<N extends RouteName> = z.input<(typeof routes)[N]['input']>
export type RouteResponse<N extends RouteName> = z.output<(typeof routes)[N]['response']>
