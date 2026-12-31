import type { z } from 'zod'
import { categoryPolicy, reviewReason } from '@nivaran/contracts'

export type CategoryPolicy = z.infer<typeof categoryPolicy>
export type ReviewReason = z.infer<typeof reviewReason>

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.8

export type PolicySnapshot = {
  readonly categoryId: string
  readonly responsibleDepartmentId: string
  readonly defaultAssignee: string
  readonly slaDays: number
  readonly defaultPriority: CategoryPolicy['defaultPriority']
  readonly sensitive: boolean
  readonly identityHiding: boolean
  readonly autoResolutionAllowed: boolean
  readonly policyVersion: string
}

export type PolicyGateInput = {
  readonly policy: CategoryPolicy | null
  readonly confidence: number | null
  readonly conflictingEvidence?: boolean
  readonly jurisdictionKnown?: boolean
  readonly confidenceThreshold?: number
}

export type PolicyGateDecision = {
  readonly targetStatus: 'ASSIGNED' | 'HUMAN_REVIEW'
  readonly reason: ReviewReason | null
  readonly autoResolutionPermitted: boolean
  readonly autoClosurePermitted: false
  readonly requiresProtectedIdentity: boolean
}

export function toPolicySnapshot(policy: CategoryPolicy): PolicySnapshot {
  return {
    categoryId: policy.categoryId,
    responsibleDepartmentId: policy.responsibleDepartmentId,
    defaultAssignee: policy.defaultAssignee,
    slaDays: policy.slaDays,
    defaultPriority: policy.defaultPriority,
    sensitive: policy.sensitive,
    identityHiding: policy.identityHiding,
    autoResolutionAllowed: policy.autoResolutionAllowed,
    policyVersion: policy.policyVersion,
  }
}

export function isValidPolicy(candidate: unknown): candidate is CategoryPolicy {
  return categoryPolicy.safeParse(candidate).success
}

export function evaluatePolicyGate(input: PolicyGateInput): PolicyGateDecision {
  const threshold = input.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD
  const policy = input.policy

  // Unknown, missing, or malformed category policy fails closed to human review.
  if (!isValidPolicy(policy)) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNKNOWN_POLICY',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: false,
    }
  }

  // Identity-hiding and sensitive cases ALWAYS enter human review, regardless of autoResolutionAllowed.
  if (policy.identityHiding) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'IDENTITY_HIDING',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: true,
    }
  }

  if (policy.sensitive) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'SENSITIVE',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: false,
    }
  }

  if (input.conflictingEvidence) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'CONFLICTING_EVIDENCE',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: false,
    }
  }

  if (input.jurisdictionKnown === false) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNKNOWN_JURISDICTION',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: false,
    }
  }

  if (
    input.confidence === null ||
    !Number.isFinite(input.confidence) ||
    input.confidence < 0 ||
    input.confidence > 1 ||
    input.confidence < threshold
  ) {
    return {
      targetStatus: 'HUMAN_REVIEW',
      reason: 'UNCERTAIN',
      autoResolutionPermitted: false,
      autoClosurePermitted: false,
      requiresProtectedIdentity: false,
    }
  }

  return {
    targetStatus: 'ASSIGNED',
    reason: null,
    autoResolutionPermitted: policy.autoResolutionAllowed,
    // D-ARCH-03: routine automation may resolve after verified completion, never auto-close.
    autoClosurePermitted: false,
    requiresProtectedIdentity: false,
  }
}

export type PolicyCurrencyResult =
  | { readonly stale: false }
  | { readonly stale: true; readonly reason: ReviewReason }

export function checkPolicyCurrency(
  snapshot: PolicySnapshot | null,
  current: CategoryPolicy | null,
): PolicyCurrencyResult {
  if (!snapshot || !isValidPolicy(current)) {
    return { stale: true, reason: 'UNKNOWN_POLICY' }
  }
  if (current.identityHiding && !snapshot.identityHiding) {
    return { stale: true, reason: 'IDENTITY_HIDING' }
  }
  if (current.sensitive && !snapshot.sensitive) {
    return { stale: true, reason: 'SENSITIVE' }
  }
  if (
    snapshot.policyVersion !== current.policyVersion ||
    snapshot.sensitive !== current.sensitive ||
    snapshot.identityHiding !== current.identityHiding ||
    snapshot.autoResolutionAllowed !== current.autoResolutionAllowed ||
    snapshot.responsibleDepartmentId !== current.responsibleDepartmentId ||
    snapshot.slaDays !== current.slaDays
  ) {
    return {
      stale: true,
      reason: current.identityHiding
        ? 'IDENTITY_HIDING'
        : current.sensitive
          ? 'SENSITIVE'
          : 'UNKNOWN_POLICY',
    }
  }
  return { stale: false }
}

export function canResolveWithCurrentPolicy(params: {
  readonly policy: CategoryPolicy | null
  readonly actorIsSystem: boolean
  readonly hasVerifiedCompletionReceipt: boolean
}): { readonly allowed: true } | { readonly allowed: false; readonly reason: ReviewReason | 'MISSING_RECEIPT' } {
  const { policy, actorIsSystem, hasVerifiedCompletionReceipt } = params
  if (!isValidPolicy(policy)) {
    return { allowed: false, reason: 'UNKNOWN_POLICY' }
  }
  if (actorIsSystem) {
    if (policy.identityHiding) return { allowed: false, reason: 'IDENTITY_HIDING' }
    if (policy.sensitive) return { allowed: false, reason: 'SENSITIVE' }
    if (!policy.autoResolutionAllowed) return { allowed: false, reason: 'UNKNOWN_POLICY' }
    if (!hasVerifiedCompletionReceipt) return { allowed: false, reason: 'MISSING_RECEIPT' }
  }
  return { allowed: true }
}

export function canCloseWithCurrentPolicy(params: {
  readonly policy: CategoryPolicy | null
  readonly actorIsSystem: boolean
  readonly isCitizenConfirm: boolean
  readonly isAuthorizedHuman: boolean
  readonly hasClosureReason: boolean
}): { readonly allowed: true } | { readonly allowed: false; readonly reason: ReviewReason | 'FORBIDDEN' } {
  const { policy, actorIsSystem, isCitizenConfirm, isAuthorizedHuman, hasClosureReason } = params
  // AI_SYSTEM can NEVER close any grievance.
  if (actorIsSystem) {
    return { allowed: false, reason: 'FORBIDDEN' }
  }
  // Sensitive or identity-hiding cases require authorized human closure with reason, never citizen-confirm auto-closure.
  if (!isValidPolicy(policy)) {
    if (isAuthorizedHuman && hasClosureReason) return { allowed: true }
    return { allowed: false, reason: 'UNKNOWN_POLICY' }
  }
  if (policy.identityHiding) {
    return isAuthorizedHuman && hasClosureReason
      ? { allowed: true }
      : { allowed: false, reason: 'IDENTITY_HIDING' }
  }
  if (policy.sensitive) {
    return isAuthorizedHuman && hasClosureReason
      ? { allowed: true }
      : { allowed: false, reason: 'SENSITIVE' }
  }
  if (isCitizenConfirm || (isAuthorizedHuman && hasClosureReason)) {
    return { allowed: true }
  }
  return { allowed: false, reason: 'FORBIDDEN' }
}

export function computeDueAt(submittedAtIso: string, slaDays: number | null): string | null {
  if (slaDays === null || !Number.isInteger(slaDays) || slaDays <= 0) return null
  const ms = Date.parse(submittedAtIso)
  if (!Number.isFinite(ms)) return null
  return new Date(ms + slaDays * 24 * 60 * 60 * 1000).toISOString()
}
