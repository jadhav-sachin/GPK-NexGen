import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { categoryPolicy, department } from '@nivaran/contracts'
import { decodeTimeCursor, DomainError, encodeTimeCursor } from './errors.js'
import type { CategoryPolicy } from './evaluator.js'

export type Department = z.infer<typeof department>

export type DepartmentDetail = Department & {
  readonly serviceScope: string
  readonly jurisdictionType: string
  readonly jurisdictionMapping: string
  readonly contactChannel: string
  readonly mockWebhookId: string
  readonly isRealContact: boolean
}

export interface PolicyRepository {
  listCategories(input: { cursor?: string | undefined; limit: number }): Promise<{
    items: CategoryPolicy[]
    nextCursor: string | null
  }>
  getCategoryById(categoryId: string): Promise<CategoryPolicy | null>
  listDepartments(input: { cursor?: string | undefined; limit: number }): Promise<{
    items: Department[]
    nextCursor: string | null
  }>
  getDepartmentById(departmentId: string): Promise<DepartmentDetail | null>
}

export type CategoryRow = {
  category_id: string
  category: string
  subcategory: string
  responsible_department_id: string
  default_assignee: string
  sla_days: number
  default_priority: string
  sensitive: boolean
  identity_hiding: boolean
  auto_resolution_allowed: boolean
  policy_note: string
  policy_version: string
}

export type DepartmentRow = {
  department_id: string
  department_name: string
  service_scope: string
  jurisdiction_type: string
  jurisdiction_mapping: string
  contact_channel: string
  mock_webhook_id: string
  is_real_contact: boolean
}

export function mapCategoryRow(row: CategoryRow): CategoryPolicy | null {
  const parsed = categoryPolicy.safeParse({
    categoryId: row.category_id,
    category: row.category,
    subcategory: row.subcategory,
    responsibleDepartmentId: row.responsible_department_id,
    defaultAssignee: row.default_assignee,
    slaDays: row.sla_days,
    defaultPriority: row.default_priority,
    sensitive: row.sensitive,
    identityHiding: row.identity_hiding,
    autoResolutionAllowed: row.auto_resolution_allowed,
    policyNote: row.policy_note,
    policyVersion: row.policy_version,
  })
  return parsed.success ? parsed.data : null
}

export function mapDepartmentDetailRow(row: DepartmentRow): DepartmentDetail | null {
  const base = department.safeParse({
    departmentId: row.department_id,
    departmentName: row.department_name,
  })
  if (!base.success) return null
  return {
    ...base.data,
    serviceScope: row.service_scope,
    jurisdictionType: row.jurisdiction_type,
    jurisdictionMapping: row.jurisdiction_mapping,
    contactChannel: row.contact_channel,
    mockWebhookId: row.mock_webhook_id,
    isRealContact: Boolean(row.is_real_contact),
  }
}

type Queryable = Pick<Pool | PoolClient, 'query'>

export function createPgPolicyRepository(db: Queryable): PolicyRepository {
  return {
    async listCategories({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const rows = await db.query<CategoryRow>(
        `SELECT category_id, category, subcategory, responsible_department_id,
                default_assignee, sla_days, default_priority, sensitive,
                identity_hiding, auto_resolution_allowed, policy_note, policy_version
         FROM nivaran_source.categories
         WHERE ($1::text IS NULL OR category_id > $1)
         ORDER BY category_id ASC
         LIMIT $2`,
        [decoded?.id ?? null, limit + 1],
      )
      const hasMore = rows.rows.length > limit
      const slice = hasMore ? rows.rows.slice(0, limit) : rows.rows
      const items = slice.map(mapCategoryRow).filter((c): c is CategoryPolicy => c !== null)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor('', last.categoryId) : null,
      }
    },

    async getCategoryById(categoryId: string) {
      const rows = await db.query<CategoryRow>(
        `SELECT category_id, category, subcategory, responsible_department_id,
                default_assignee, sla_days, default_priority, sensitive,
                identity_hiding, auto_resolution_allowed, policy_note, policy_version
         FROM nivaran_source.categories
         WHERE category_id = $1`,
        [categoryId],
      )
      const row = rows.rows[0]
      return row ? mapCategoryRow(row) : null
    },

    async listDepartments({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const rows = await db.query<Pick<DepartmentRow, 'department_id' | 'department_name'>>(
        `SELECT department_id, department_name
         FROM nivaran_source.departments
         WHERE ($1::text IS NULL OR department_id > $1)
         ORDER BY department_id ASC
         LIMIT $2`,
        [decoded?.id ?? null, limit + 1],
      )
      const hasMore = rows.rows.length > limit
      const slice = hasMore ? rows.rows.slice(0, limit) : rows.rows
      const items = slice.map(r => department.parse({
        departmentId: r.department_id,
        departmentName: r.department_name,
      }))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor('', last.departmentId) : null,
      }
    },

    async getDepartmentById(departmentId: string) {
      const rows = await db.query<DepartmentRow>(
        `SELECT department_id, department_name, service_scope, jurisdiction_type,
                jurisdiction_mapping, contact_channel, mock_webhook_id, is_real_contact
         FROM nivaran_source.departments
         WHERE department_id = $1`,
        [departmentId],
      )
      const row = rows.rows[0]
      return row ? mapDepartmentDetailRow(row) : null
    },
  }
}

export function createInMemoryPolicyRepository(seed: {
  categories?: CategoryPolicy[]
  departments?: DepartmentDetail[]
} = {}): PolicyRepository & {
  upsertCategory(policy: CategoryPolicy): void
  upsertDepartment(dept: DepartmentDetail): void
} {
  const categories = new Map((seed.categories ?? []).map(c => [c.categoryId, c]))
  const departments = new Map((seed.departments ?? []).map(d => [d.departmentId, d]))

  return {
    upsertCategory(policy) {
      categories.set(policy.categoryId, policy)
    },
    upsertDepartment(dept) {
      departments.set(dept.departmentId, dept)
    },
    async listCategories({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const sorted = [...categories.values()]
        .sort((a, b) => a.categoryId.localeCompare(b.categoryId))
        .filter(c => !decoded || c.categoryId > decoded.id)
      const hasMore = sorted.length > limit
      const items = sorted.slice(0, limit)
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor('', last.categoryId) : null }
    },
    async getCategoryById(categoryId) {
      return categories.get(categoryId) ?? null
    },
    async listDepartments({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const sorted = [...departments.values()]
        .sort((a, b) => a.departmentId.localeCompare(b.departmentId))
        .filter(d => !decoded || d.departmentId > decoded.id)
      const hasMore = sorted.length > limit
      const items = sorted.slice(0, limit).map(d => ({
        departmentId: d.departmentId,
        departmentName: d.departmentName,
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor('', last.departmentId) : null }
    },
    async getDepartmentById(departmentId) {
      return departments.get(departmentId) ?? null
    },
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function matchesWholeToken(haystack: string, needle: string): boolean {
  if (haystack === needle) return true
  const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(needle)}(?:$|[^\\p{L}\\p{N}])`, 'iu')
  return re.test(haystack)
}

export function isJurisdictionCompatible(dept: DepartmentDetail, broadLocation: string | null): boolean {
  if (!broadLocation) return false
  const normalizedLocation = normalizeToken(broadLocation)
  if (normalizedLocation.length < 2) return false

  const rawMapping = normalizeToken(dept.jurisdictionMapping)
  if (!rawMapping) return false

  // Only accept an explicit standalone wildcard (never substring "all" inside words like "hall"/"mall").
  if (rawMapping === 'all' || rawMapping === 'district-wide' || rawMapping === 'district') {
    return true
  }

  // Handle descriptive list prefixes like "All 16 sample talukas: A; B; C" by validating only the listed entries.
  const colonIndex = rawMapping.indexOf(':')
  const listSection = colonIndex >= 0 ? rawMapping.slice(colonIndex + 1) : rawMapping
  const tokens = listSection
    .split(/[,;|/]+/)
    .map(normalizeToken)
    .filter(token => token.length >= 2)

  if (tokens.length === 0) return false
  return tokens.some(token => matchesWholeToken(normalizedLocation, token))
}
