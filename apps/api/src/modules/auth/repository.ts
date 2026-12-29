import type { Pool, PoolClient } from 'pg'
import { id as uuidSchema, language, role as roleSchema, sourceId, type Language, type Role } from '@nivaran/contracts'
import type { TrustedPrincipal, TrustedProfile } from './identity.js'

export class AuthAuthorizationError extends Error {
  constructor(
    public readonly code: 'FORBIDDEN' | 'VALIDATION' | 'CONFLICT',
    message: string,
  ) {
    super(message)
  }
}

export type StaffProvisionInput = {
  readonly userId: string
  readonly role: 'officer' | 'admin'
  readonly departmentId: string | null
  readonly canReviewUnassigned?: boolean
  readonly canAccessProtectedIdentity?: boolean
  readonly preferredLanguage?: Language
}

export interface ProfileRepository {
  findByUserId(userId: string): Promise<TrustedProfile | null>
  existsByUserId(userId: string): Promise<boolean>
  provisionCitizen(userId: string, preferredLanguage?: Language): Promise<TrustedProfile>
  provisionStaff(actor: TrustedPrincipal, input: StaffProvisionInput): Promise<TrustedProfile>
  seedStaff(input: StaffProvisionInput, seedSource?: string): Promise<TrustedProfile>
}

type ProfileRow = {
  user_id: string
  role: string
  department_id: string | null
  can_review_unassigned: boolean
  can_access_protected_identity: boolean
  active: boolean
  preferred_language: string
}

function mapProfileRow(row: ProfileRow): TrustedProfile | null {
  const userIdParsed = uuidSchema.safeParse(row.user_id)
  const roleParsed = roleSchema.safeParse(row.role)
  const langParsed = language.safeParse(row.preferred_language)
  if (!userIdParsed.success || !roleParsed.success || !langParsed.success) return null

  const base = {
    canReviewUnassigned: Boolean(row.can_review_unassigned),
    canAccessProtectedIdentity: Boolean(row.can_access_protected_identity),
    active: Boolean(row.active),
    preferredLanguage: langParsed.data,
  }

  if (roleParsed.data === 'citizen') {
    if (row.department_id !== null || base.canReviewUnassigned || base.canAccessProtectedIdentity) {
      return null
    }
    return { userId: userIdParsed.data, role: 'citizen', departmentId: null, ...base }
  }
  if (roleParsed.data === 'officer') {
    const dept = sourceId.safeParse(row.department_id)
    if (!dept.success) return null
    return { userId: userIdParsed.data, role: 'officer', departmentId: dept.data, ...base }
  }
  const dept = row.department_id === null ? null : sourceId.safeParse(row.department_id)
  if (dept !== null && !dept.success) return null
  return {
    userId: userIdParsed.data,
    role: 'admin',
    departmentId: dept ? dept.data : null,
    ...base,
  }
}

function validateStaffInput(input: StaffProvisionInput): {
  userId: string
  role: 'officer' | 'admin'
  departmentId: string | null
  canReviewUnassigned: boolean
  canAccessProtectedIdentity: boolean
  preferredLanguage: Language
} {
  const userIdParsed = uuidSchema.safeParse(input.userId)
  if (!userIdParsed.success) {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid user identifier')
  }
  const rawRole: string = input.role
  if (rawRole !== 'officer' && rawRole !== 'admin') {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid staff role')
  }
  if (rawRole === 'officer' && !sourceId.safeParse(input.departmentId).success) {
    throw new AuthAuthorizationError('VALIDATION', 'Officer requires a valid department')
  }
  if (rawRole === 'admin' && input.departmentId !== null && !sourceId.safeParse(input.departmentId).success) {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid department identifier')
  }
  const langParsed = language.safeParse(input.preferredLanguage ?? 'en')
  if (!langParsed.success) {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid language')
  }
  return {
    userId: userIdParsed.data,
    role: rawRole,
    departmentId: input.departmentId,
    canReviewUnassigned: Boolean(input.canReviewUnassigned ?? rawRole === 'admin'),
    canAccessProtectedIdentity: Boolean(input.canAccessProtectedIdentity ?? false),
    preferredLanguage: langParsed.data,
  }
}

type Queryable = Pick<Pool | PoolClient, 'query'>

export function createPgProfileRepository(db: Queryable): ProfileRepository {
  async function findByUserId(userId: string): Promise<TrustedProfile | null> {
    if (!uuidSchema.safeParse(userId).success) return null
    const result = await db.query<ProfileRow>(
      `SELECT user_id, role, department_id, can_review_unassigned,
              can_access_protected_identity, active, preferred_language
       FROM public.profiles
       WHERE user_id = $1`,
      [userId],
    )
    const row = result.rows[0]
    if (!row) return null
    const mapped = mapProfileRow(row)
    return mapped?.active ? mapped : null
  }

  async function upsertStaff(input: StaffProvisionInput, provisionedBy: string): Promise<TrustedProfile> {
    const validated = validateStaffInput(input)
    const result = await db.query<ProfileRow>(
      `INSERT INTO public.profiles (
         user_id, role, department_id, can_review_unassigned,
         can_access_protected_identity, active, preferred_language, provisioned_by
       )
       VALUES ($1, $2, $3, $4, $5, true, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET
         role = EXCLUDED.role,
         department_id = EXCLUDED.department_id,
         can_review_unassigned = EXCLUDED.can_review_unassigned,
         can_access_protected_identity = EXCLUDED.can_access_protected_identity,
         active = true,
         preferred_language = EXCLUDED.preferred_language,
         provisioned_by = EXCLUDED.provisioned_by,
         updated_at = transaction_timestamp()
       RETURNING user_id, role, department_id, can_review_unassigned,
                 can_access_protected_identity, active, preferred_language`,
      [
        validated.userId,
        validated.role,
        validated.departmentId,
        validated.canReviewUnassigned,
        validated.canAccessProtectedIdentity,
        validated.preferredLanguage,
        provisionedBy,
      ],
    )
    const mapped = result.rows[0] ? mapProfileRow(result.rows[0]) : null
    if (!mapped) throw new AuthAuthorizationError('CONFLICT', 'Profile provisioning failed')
    return mapped
  }

  async function existsByUserId(userId: string): Promise<boolean> {
    if (!uuidSchema.safeParse(userId).success) return false
    const result = await db.query<{ exists: number }>(
      'SELECT 1 AS exists FROM public.profiles WHERE user_id = $1 LIMIT 1',
      [userId],
    )
    return result.rows.length > 0
  }

  return {
    findByUserId,
    existsByUserId,
    async provisionCitizen(userId: string, preferredLanguage: Language = 'en'): Promise<TrustedProfile> {
      const userIdParsed = uuidSchema.safeParse(userId)
      const langParsed = language.safeParse(preferredLanguage)
      if (!userIdParsed.success || !langParsed.success) {
        throw new AuthAuthorizationError('VALIDATION', 'Invalid citizen provisioning input')
      }
      // Hardcoded citizen role; never elevates or overwrites an existing profile.
      await db.query(
        `INSERT INTO public.profiles (
           user_id, role, department_id, can_review_unassigned,
           can_access_protected_identity, active, preferred_language, provisioned_by
         )
         VALUES ($1, 'citizen', NULL, false, false, true, $2, 'citizen_signup')
         ON CONFLICT (user_id) DO NOTHING`,
        [userIdParsed.data, langParsed.data],
      )
      const profile = await findByUserId(userIdParsed.data)
      if (!profile) {
        throw new AuthAuthorizationError('FORBIDDEN', 'Account is not active')
      }
      return profile
    },
    async provisionStaff(actor: TrustedPrincipal, input: StaffProvisionInput): Promise<TrustedProfile> {
      if (!actor.profile.active || actor.profile.role !== 'admin') {
        throw new AuthAuthorizationError('FORBIDDEN', 'Only authorized administrators may provision staff')
      }
      return upsertStaff(input, actor.profile.userId)
    },
    async seedStaff(input: StaffProvisionInput, seedSource = 'approved_seed'): Promise<TrustedProfile> {
      const label = seedSource.trim()
      if (!label) throw new AuthAuthorizationError('VALIDATION', 'Seed source required')
      return upsertStaff(input, label)
    },
  }
}

export function createInMemoryProfileRepository(initial: TrustedProfile[] = []): ProfileRepository {
  const store = new Map<string, TrustedProfile>(initial.map(p => [p.userId, p]))

  function buildStaff(input: StaffProvisionInput): TrustedProfile {
    const validated = validateStaffInput(input)
    if (validated.role === 'officer') {
      return {
        userId: validated.userId,
        role: 'officer',
        departmentId: validated.departmentId as string,
        canReviewUnassigned: validated.canReviewUnassigned,
        canAccessProtectedIdentity: validated.canAccessProtectedIdentity,
        active: true,
        preferredLanguage: validated.preferredLanguage,
      }
    }
    return {
      userId: validated.userId,
      role: 'admin',
      departmentId: validated.departmentId,
      canReviewUnassigned: validated.canReviewUnassigned,
      canAccessProtectedIdentity: validated.canAccessProtectedIdentity,
      active: true,
      preferredLanguage: validated.preferredLanguage,
    }
  }

  return {
    async findByUserId(userId: string) {
      const p = store.get(userId)
      return p?.active ? p : null
    },
    async existsByUserId(userId: string) {
      return store.has(userId)
    },
    async provisionCitizen(userId: string, preferredLanguage: Language = 'en') {
      const userIdParsed = uuidSchema.safeParse(userId)
      const langParsed = language.safeParse(preferredLanguage)
      if (!userIdParsed.success || !langParsed.success) {
        throw new AuthAuthorizationError('VALIDATION', 'Invalid citizen provisioning input')
      }
      const existing = store.get(userIdParsed.data)
      if (existing) {
        if (!existing.active) throw new AuthAuthorizationError('FORBIDDEN', 'Account is not active')
        return existing
      }
      const created: TrustedProfile = {
        userId: userIdParsed.data,
        role: 'citizen',
        departmentId: null,
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
        active: true,
        preferredLanguage: langParsed.data,
      }
      store.set(created.userId, created)
      return created
    },
    async provisionStaff(actor: TrustedPrincipal, input: StaffProvisionInput) {
      if (!actor.profile.active || actor.profile.role !== 'admin') {
        throw new AuthAuthorizationError('FORBIDDEN', 'Only authorized administrators may provision staff')
      }
      const next = buildStaff(input)
      store.set(next.userId, next)
      return next
    },
    async seedStaff(input: StaffProvisionInput) {
      const next = buildStaff(input)
      store.set(next.userId, next)
      return next
    },
  }
}

export type RoleCheck = Role
