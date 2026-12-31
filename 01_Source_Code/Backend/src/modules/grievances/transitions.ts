import type { GrievanceStatus } from './types.js'

const LEGAL_TRANSITIONS: Record<GrievanceStatus, ReadonlySet<GrievanceStatus>> = {
  SUBMITTED: new Set(['ASSESSING', 'HUMAN_REVIEW', 'ASSIGNED']),
  ASSESSING: new Set(['HUMAN_REVIEW', 'ASSIGNED']),
  HUMAN_REVIEW: new Set(['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  ASSIGNED: new Set(['IN_PROGRESS', 'HUMAN_REVIEW', 'RESOLVED']),
  IN_PROGRESS: new Set(['RESOLVED', 'HUMAN_REVIEW']),
  RESOLVED: new Set(['CLOSED', 'REOPENED']),
  CLOSED: new Set(['REOPENED']),
  REOPENED: new Set(['HUMAN_REVIEW', 'ASSIGNED']),
}

export function isLegalTransition(from: GrievanceStatus, to: GrievanceStatus): boolean {
  return LEGAL_TRANSITIONS[from].has(to)
}
