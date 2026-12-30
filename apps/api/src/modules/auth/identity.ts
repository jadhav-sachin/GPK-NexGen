import type { Language, OperationalLevel, Session } from '@nivaran/contracts'

// Internal service identity for automated workflow execution and auditing.
// Never accepted as a client role or login identity.
export const AI_SYSTEM_ACTOR = Object.freeze({
  kind: 'system' as const,
  actorId: 'AI_SYSTEM' as const,
  isHuman: false as const,
})

export type SystemActor = typeof AI_SYSTEM_ACTOR

export type TrustedProfile = Session['profile'] & {
  readonly canReviewUnassigned: boolean
  readonly canAccessProtectedIdentity: boolean
  readonly active: boolean
  readonly preferredLanguage: Language
  readonly operationalLevel?: OperationalLevel
  readonly displayName?: string | null
  readonly profileComplete?: boolean
}

export type TrustedPrincipal = {
  readonly profile: TrustedProfile
  readonly expiresAt: string
}

export type AuditActor =
  | SystemActor
  | {
      readonly kind: 'human'
      readonly actorId: string
      readonly role: Session['profile']['role']
      readonly isHuman: true
    }

export function toSession(principal: TrustedPrincipal): Session {
  const { userId, role, departmentId, operationalLevel, displayName, profileComplete } = principal.profile
  if (role === 'citizen') {
    return {
      profile: {
        userId,
        role: 'citizen',
        departmentId: null,
        ...(profileComplete !== undefined ? { profileComplete } : {}),
      },
      expiresAt: principal.expiresAt,
    }
  }
  return {
    profile: {
      userId,
      role,
      departmentId,
      ...(operationalLevel ? { operationalLevel } : {}),
      ...(displayName ? { displayName } : {}),
    } as Session['profile'],
    expiresAt: principal.expiresAt,
  }
}

export function toHumanActor(principal: TrustedPrincipal): AuditActor {
  return {
    kind: 'human',
    actorId: principal.profile.userId,
    role: principal.profile.role,
    isHuman: true,
  }
}

export function isSystemActor(actor: AuditActor): actor is SystemActor {
  return actor.kind === 'system' && actor.actorId === 'AI_SYSTEM'
}
