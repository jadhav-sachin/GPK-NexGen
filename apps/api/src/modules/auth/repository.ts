import type { Pool, PoolClient } from 'pg'
import {
  id as uuidSchema,
  language,
  operationalLevel as operationalLevelSchema,
  role as roleSchema,
  sourceId,
  type Language,
  type OperationalLevel,
  type Role,
} from '@nivaran/contracts'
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
  readonly operationalLevel?: OperationalLevel
  readonly displayName?: string | null
  readonly canReviewUnassigned?: boolean
  readonly canAccessProtectedIdentity?: boolean
  readonly preferredLanguage?: Language
}

export type StaffDirectoryEntry = TrustedProfile & {
  readonly provisionedBy: string
  readonly createdAt: string | null
  readonly updatedAt: string | null
}

export type StaffUpdatePatch = {
  readonly displayName?: string | null
  readonly departmentId?: string | null
  readonly operationalLevel?: OperationalLevel
  readonly canReviewUnassigned?: boolean
  readonly canAccessProtectedIdentity?: boolean
  readonly active?: boolean
  readonly preferredLanguage?: Language
}

export type OwnProfileDetails = {
  readonly userId: string
  readonly role: Role
  readonly displayName: string | null
  readonly phone: string | null
  readonly locality: string | null
  readonly city: string | null
  readonly preferredLanguage: Language
  readonly createdAt: string | null
}

export type OwnProfilePatch = {
  readonly displayName?: string | null | undefined
  readonly phone?: string | null | undefined
  readonly locality?: string | null | undefined
  readonly city?: string | null | undefined
  readonly preferredLanguage?: Language | undefined
}

export interface ProfileRepository {
  findByUserId(userId: string): Promise<TrustedProfile | null>
  existsByUserId(userId: string): Promise<boolean>
  provisionCitizen(userId: string, preferredLanguage?: Language): Promise<TrustedProfile>
  provisionStaff(actor: TrustedPrincipal, input: StaffProvisionInput): Promise<TrustedProfile>
  seedStaff(input: StaffProvisionInput, seedSource?: string): Promise<TrustedProfile>
  findActiveDepartmentOfficer?(departmentId: string, level: OperationalLevel): Promise<TrustedProfile | null>
  listStaffProfiles?(): Promise<StaffDirectoryEntry[]>
  updateStaffProfile?(actor: TrustedPrincipal, userId: string, patch: StaffUpdatePatch): Promise<StaffDirectoryEntry>
  getOwnProfileDetails?(userId: string): Promise<OwnProfileDetails | null>
  updateOwnProfile?(userId: string, patch: OwnProfilePatch): Promise<OwnProfileDetails>
}

type ProfileRow = {
  user_id: string
  role: string
  department_id: string | null
  operational_level?: string | null
  display_name?: string | null
  phone?: string | null
  locality?: string | null
  city?: string | null
  can_review_unassigned: boolean
  can_access_protected_identity: boolean
  active: boolean
  preferred_language: string
  provisioned_by?: string | null
  created_at?: string | Date | null
  updated_at?: string | Date | null
}

function mapProfileRow(row: ProfileRow): TrustedProfile | null {
  const userIdParsed = uuidSchema.safeParse(row.user_id)
  const roleParsed = roleSchema.safeParse(row.role)
  const langParsed = language.safeParse(row.preferred_language)
  if (!userIdParsed.success || !roleParsed.success || !langParsed.success) return null

  const levelParsed = operationalLevelSchema.safeParse(row.operational_level ?? 'DUTY_OFFICER')
  const base = {
    canReviewUnassigned: Boolean(row.can_review_unassigned),
    canAccessProtectedIdentity: Boolean(row.can_access_protected_identity),
    active: Boolean(row.active),
    preferredLanguage: langParsed.data,
    operationalLevel: levelParsed.success ? levelParsed.data : ('DUTY_OFFICER' as const),
    displayName: row.display_name ?? null,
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
  operationalLevel: OperationalLevel
  displayName: string | null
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
  const levelParsed = operationalLevelSchema.safeParse(
    input.operationalLevel ?? (rawRole === 'admin' ? 'SENIOR_OFFICER' : 'DUTY_OFFICER'),
  )
  if (!levelParsed.success) {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid operational level')
  }
  const langParsed = language.safeParse(input.preferredLanguage ?? 'en')
  if (!langParsed.success) {
    throw new AuthAuthorizationError('VALIDATION', 'Invalid language')
  }
  const displayName =
    input.displayName === undefined || input.displayName === null
      ? null
      : input.displayName.trim() || null
  return {
    userId: userIdParsed.data,
    role: rawRole,
    departmentId: input.departmentId,
    operationalLevel: levelParsed.data,
    displayName,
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
      `SELECT user_id, role, department_id, operational_level, display_name, can_review_unassigned,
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
         user_id, role, department_id, operational_level, display_name, can_review_unassigned,
         can_access_protected_identity, active, preferred_language, provisioned_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9)
       ON CONFLICT (user_id) DO UPDATE SET
         role = EXCLUDED.role,
         department_id = EXCLUDED.department_id,
         operational_level = EXCLUDED.operational_level,
         display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
         can_review_unassigned = EXCLUDED.can_review_unassigned,
         can_access_protected_identity = EXCLUDED.can_access_protected_identity,
         active = true,
         preferred_language = EXCLUDED.preferred_language,
         provisioned_by = EXCLUDED.provisioned_by,
         updated_at = transaction_timestamp()
       WHERE public.profiles.role <> 'citizen'
       RETURNING user_id, role, department_id, operational_level, display_name, can_review_unassigned,
                 can_access_protected_identity, active, preferred_language`,
      [
        validated.userId,
        validated.role,
        validated.departmentId,
        validated.operationalLevel,
        validated.displayName,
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
    async findActiveDepartmentOfficer(departmentId: string, level: OperationalLevel): Promise<TrustedProfile | null> {
      if (!sourceId.safeParse(departmentId).success) return null
      const result = await db.query<ProfileRow>(
        `SELECT user_id, role, department_id, operational_level, display_name, can_review_unassigned,
                can_access_protected_identity, active, preferred_language
         FROM public.profiles
         WHERE role = 'officer'
           AND active = true
           AND department_id = $1
           AND operational_level = $2
         ORDER BY updated_at ASC, user_id ASC
         LIMIT 1`,
        [departmentId, level],
      )
      return result.rows[0] ? mapProfileRow(result.rows[0]) : null
    },
    async listStaffProfiles(): Promise<StaffDirectoryEntry[]> {
      const result = await db.query<ProfileRow>(
        `SELECT user_id, role, department_id, operational_level, display_name, can_review_unassigned,
                can_access_protected_identity, active, preferred_language, provisioned_by, created_at, updated_at
         FROM public.profiles
         WHERE role IN ('officer', 'admin')
         ORDER BY role ASC, department_id ASC NULLS LAST, operational_level ASC, user_id ASC`,
      )
      return result.rows.flatMap(row => {
        const mapped = mapProfileRow(row)
        if (!mapped || mapped.role === 'citizen') return []
        return [{
          ...mapped,
          provisionedBy: row.provisioned_by ?? 'approved_seed',
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
          updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
        }]
      })
    },
    async updateStaffProfile(
      actor: TrustedPrincipal,
      userId: string,
      patch: StaffUpdatePatch,
    ): Promise<StaffDirectoryEntry> {
      if (!actor.profile.active || actor.profile.role !== 'admin') {
        throw new AuthAuthorizationError('FORBIDDEN', 'Only authorized administrators may update staff')
      }
      if (!uuidSchema.safeParse(userId).success) {
        throw new AuthAuthorizationError('VALIDATION', 'Invalid user identifier')
      }
      if (userId === actor.profile.userId && patch.active === false) {
        throw new AuthAuthorizationError('CONFLICT', 'Cannot deactivate your own administrator account')
      }
      const currentRes = await db.query<ProfileRow>(
        `SELECT user_id, role, department_id, operational_level, display_name, can_review_unassigned,
                can_access_protected_identity, active, preferred_language, provisioned_by, created_at, updated_at
         FROM public.profiles
         WHERE user_id = $1`,
        [userId],
      )
      const currentRow = currentRes.rows[0]
      if (!currentRow || currentRow.role === 'citizen') {
        throw new AuthAuthorizationError('CONFLICT', 'Staff profile not found or cannot modify citizen account')
      }
      const nextDept = patch.departmentId !== undefined ? patch.departmentId : currentRow.department_id
      if (currentRow.role === 'officer' && !sourceId.safeParse(nextDept).success) {
        throw new AuthAuthorizationError('VALIDATION', 'Officer requires a valid department')
      }
      const nextLevel = patch.operationalLevel ?? (currentRow.operational_level as OperationalLevel | undefined) ?? 'DUTY_OFFICER'
      const nextDisplayName = patch.displayName !== undefined ? (patch.displayName?.trim() || null) : (currentRow.display_name ?? null)
      const nextReview = patch.canReviewUnassigned ?? Boolean(currentRow.can_review_unassigned)
      const nextProtected = patch.canAccessProtectedIdentity ?? Boolean(currentRow.can_access_protected_identity)
      const nextActive = patch.active ?? Boolean(currentRow.active)
      const nextLang = patch.preferredLanguage ?? (currentRow.preferred_language as Language)

      const updated = await db.query<ProfileRow>(
        `UPDATE public.profiles
         SET department_id = $2,
             operational_level = $3,
             display_name = $4,
             can_review_unassigned = $5,
             can_access_protected_identity = $6,
             active = $7,
             preferred_language = $8,
             updated_at = transaction_timestamp()
         WHERE user_id = $1 AND role IN ('officer', 'admin')
         RETURNING user_id, role, department_id, operational_level, display_name, can_review_unassigned,
                   can_access_protected_identity, active, preferred_language, provisioned_by, created_at, updated_at`,
        [userId, nextDept, nextLevel, nextDisplayName, nextReview, nextProtected, nextActive, nextLang],
      )
      const row = updated.rows[0]
      const mapped = row ? mapProfileRow(row) : null
      if (!mapped || mapped.role === 'citizen') {
        throw new AuthAuthorizationError('CONFLICT', 'Staff profile update failed')
      }
      return {
        ...mapped,
        provisionedBy: row!.provisioned_by ?? 'approved_seed',
        createdAt: row!.created_at ? new Date(row!.created_at).toISOString() : null,
        updatedAt: row!.updated_at ? new Date(row!.updated_at).toISOString() : null,
      }
    },
    async getOwnProfileDetails(userId: string): Promise<OwnProfileDetails | null> {
      if (!uuidSchema.safeParse(userId).success) return null
      let row: ProfileRow | undefined
      try {
        const result = await db.query<ProfileRow>(
          `SELECT user_id, role, display_name, phone, locality, city, preferred_language, created_at
           FROM public.profiles
           WHERE user_id = $1 AND active = true`,
          [userId],
        )
        row = result.rows[0]
      } catch {
        const result = await db.query<ProfileRow>(
          `SELECT user_id, role, display_name, preferred_language, created_at
           FROM public.profiles
           WHERE user_id = $1 AND active = true`,
          [userId],
        )
        row = result.rows[0]
      }
      if (!row) return null
      const roleParsed = roleSchema.safeParse(row.role)
      const langParsed = language.safeParse(row.preferred_language)
      if (!roleParsed.success || !langParsed.success) return null
      return {
        userId: row.user_id,
        role: roleParsed.data,
        displayName: row.display_name ?? null,
        phone: row.phone ?? null,
        locality: row.locality ?? null,
        city: row.city ?? null,
        preferredLanguage: langParsed.data,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      }
    },
    async updateOwnProfile(userId: string, patch: OwnProfilePatch): Promise<OwnProfileDetails> {
      if (!uuidSchema.safeParse(userId).success) {
        throw new AuthAuthorizationError('VALIDATION', 'Invalid user identifier')
      }
      const current = await this.getOwnProfileDetails!(userId)
      if (!current) {
        throw new AuthAuthorizationError('FORBIDDEN', 'Account is not active')
      }
      const nextDisplayName = patch.displayName !== undefined ? (patch.displayName?.trim() || null) : current.displayName
      const nextPhone = patch.phone !== undefined ? (patch.phone?.trim() || null) : current.phone
      const nextLocality = patch.locality !== undefined ? (patch.locality?.trim() || null) : current.locality
      const nextCity = patch.city !== undefined ? (patch.city?.trim() || null) : current.city
      const nextLang = patch.preferredLanguage ?? current.preferredLanguage
      if (!language.safeParse(nextLang).success) {
        throw new AuthAuthorizationError('VALIDATION', 'Invalid language')
      }
      try {
        await db.query(
          `UPDATE public.profiles
           SET display_name = $2,
               phone = $3,
               locality = $4,
               city = $5,
               preferred_language = $6,
               updated_at = transaction_timestamp()
           WHERE user_id = $1 AND active = true`,
          [userId, nextDisplayName, nextPhone, nextLocality, nextCity, nextLang],
        )
      } catch {
        await db.query(
          `UPDATE public.profiles
           SET display_name = $2,
               preferred_language = $3,
               updated_at = transaction_timestamp()
           WHERE user_id = $1 AND active = true`,
          [userId, nextDisplayName, nextLang],
        )
      }
      return {
        ...current,
        displayName: nextDisplayName,
        phone: nextPhone,
        locality: nextLocality,
        city: nextCity,
        preferredLanguage: nextLang,
      }
    },
  }
}

export function createInMemoryProfileRepository(initial: TrustedProfile[] = []): ProfileRepository {
  const store = new Map<string, TrustedProfile>(initial.map(p => [p.userId, p]))
  const extraStore = new Map<string, { phone: string | null; locality: string | null; city: string | null }>()

  function buildStaff(input: StaffProvisionInput): TrustedProfile {
    const validated = validateStaffInput(input)
    if (validated.role === 'officer') {
      return {
        userId: validated.userId,
        role: 'officer',
        departmentId: validated.departmentId as string,
        operationalLevel: validated.operationalLevel,
        displayName: validated.displayName,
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
      operationalLevel: validated.operationalLevel,
      displayName: validated.displayName,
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
      if (store.get(next.userId)?.role === 'citizen') {
        throw new AuthAuthorizationError('CONFLICT', 'Cannot overwrite existing citizen profile')
      }
      store.set(next.userId, next)
      return next
    },
    async seedStaff(input: StaffProvisionInput) {
      const next = buildStaff(input)
      if (store.get(next.userId)?.role === 'citizen') {
        throw new AuthAuthorizationError('CONFLICT', 'Cannot overwrite existing citizen profile')
      }
      store.set(next.userId, next)
      return next
    },
    async findActiveDepartmentOfficer(departmentId: string, level: OperationalLevel) {
      for (const p of store.values()) {
        if (
          p.role === 'officer' &&
          p.active &&
          p.departmentId === departmentId &&
          (p.operationalLevel ?? 'DUTY_OFFICER') === level
        ) {
          return p
        }
      }
      return null
    },
    async listStaffProfiles(): Promise<StaffDirectoryEntry[]> {
      const out: StaffDirectoryEntry[] = []
      for (const p of store.values()) {
        if (p.role === 'citizen') continue
        out.push({
          ...p,
          operationalLevel: p.operationalLevel ?? (p.role === 'admin' ? 'SENIOR_OFFICER' : 'DUTY_OFFICER'),
          displayName: p.displayName ?? null,
          provisionedBy: 'approved_seed',
          createdAt: null,
          updatedAt: null,
        })
      }
      return out
    },
    async updateStaffProfile(actor: TrustedPrincipal, userId: string, patch: StaffUpdatePatch): Promise<StaffDirectoryEntry> {
      if (!actor.profile.active || actor.profile.role !== 'admin') {
        throw new AuthAuthorizationError('FORBIDDEN', 'Only authorized administrators may update staff')
      }
      if (userId === actor.profile.userId && patch.active === false) {
        throw new AuthAuthorizationError('CONFLICT', 'Cannot deactivate your own administrator account')
      }
      const current = store.get(userId)
      if (!current || current.role === 'citizen') {
        throw new AuthAuthorizationError('CONFLICT', 'Staff profile not found or cannot modify citizen account')
      }
      const nextDept = patch.departmentId !== undefined ? patch.departmentId : current.departmentId
      if (current.role === 'officer' && !sourceId.safeParse(nextDept).success) {
        throw new AuthAuthorizationError('VALIDATION', 'Officer requires a valid department')
      }
      const updated: TrustedProfile = {
        ...current,
        departmentId: nextDept as string,
        operationalLevel: patch.operationalLevel ?? current.operationalLevel ?? 'DUTY_OFFICER',
        displayName: patch.displayName !== undefined ? (patch.displayName?.trim() || null) : (current.displayName ?? null),
        canReviewUnassigned: patch.canReviewUnassigned ?? current.canReviewUnassigned,
        canAccessProtectedIdentity: patch.canAccessProtectedIdentity ?? current.canAccessProtectedIdentity,
        active: patch.active ?? current.active,
        preferredLanguage: patch.preferredLanguage ?? current.preferredLanguage,
      }
      store.set(userId, updated)
      return {
        ...updated,
        operationalLevel: updated.operationalLevel ?? 'DUTY_OFFICER',
        displayName: updated.displayName ?? null,
        provisionedBy: 'approved_seed',
        createdAt: null,
        updatedAt: null,
      }
    },
    async getOwnProfileDetails(userId: string): Promise<OwnProfileDetails | null> {
      const p = store.get(userId)
      if (!p || !p.active) return null
      const extra = extraStore.get(userId)
      return {
        userId: p.userId,
        role: p.role,
        displayName: p.displayName ?? null,
        phone: extra?.phone ?? null,
        locality: extra?.locality ?? null,
        city: extra?.city ?? null,
        preferredLanguage: p.preferredLanguage,
        createdAt: null,
      }
    },
    async updateOwnProfile(userId: string, patch: OwnProfilePatch): Promise<OwnProfileDetails> {
      const p = store.get(userId)
      if (!p || !p.active) {
        throw new AuthAuthorizationError('FORBIDDEN', 'Account is not active')
      }
      const extra = extraStore.get(userId) ?? { phone: null, locality: null, city: null }
      const nextExtra = {
        phone: patch.phone !== undefined ? (patch.phone?.trim() || null) : extra.phone,
        locality: patch.locality !== undefined ? (patch.locality?.trim() || null) : extra.locality,
        city: patch.city !== undefined ? (patch.city?.trim() || null) : extra.city,
      }
      extraStore.set(userId, nextExtra)
      const updated: TrustedProfile = {
        ...p,
        displayName: patch.displayName !== undefined ? (patch.displayName?.trim() || null) : (p.displayName ?? null),
        preferredLanguage: patch.preferredLanguage ?? p.preferredLanguage,
      }
      store.set(userId, updated)
      return {
        userId: updated.userId,
        role: updated.role,
        displayName: updated.displayName ?? null,
        ...nextExtra,
        preferredLanguage: updated.preferredLanguage,
        createdAt: null,
      }
    },
  }
}

export type RoleCheck = Role
