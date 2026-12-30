export {
  AI_SYSTEM_ACTOR,
  isSystemActor,
  toHumanActor,
  toSession,
  type AuditActor,
  type SystemActor,
  type TrustedPrincipal,
  type TrustedProfile,
} from './identity.js'
export {
  createJwtVerifier,
  type JwkWithMeta,
  type JwtVerifier,
  type JwtVerifierOptions,
  type VerifiedJwtClaims,
} from './jwt.js'
export {
  canAccessGrievance,
  canAccessIdentity,
  canAccessUnassignedQueue,
  isApprovedRecoveryEmail,
  redactGrievanceForCaller,
  redactPublicRecord,
  sanitizeRedirectUrl,
  type GrievanceAccessTarget,
  type GrievanceIdentityRecord,
} from './authorization.js'
export {
  AuthAuthorizationError,
  createInMemoryProfileRepository,
  createPgProfileRepository,
  type ProfileRepository,
  type StaffDirectoryEntry,
  type StaffProvisionInput,
  type StaffUpdatePatch,
} from './repository.js'
export { createAdminStaffRouter, type AdminStaffRouterDeps } from './admin-router.js'
export {
  AuthServiceError,
  createAuthService,
  createSupabaseAuthGateway,
  type AuthService,
  type SupabaseAuthGateway,
  type SupabaseAuthServiceOptions,
} from './supabase-auth.js'
export {
  extractBearerToken,
  getPrincipal,
  requireAuth,
  requireRole,
  requireUnassignedReview,
} from './middleware.js'
export { createAuthRouter } from './router.js'
